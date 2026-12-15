import { REGEX_BETWEEN_PARENS } from '@directus/constants';
import { ForbiddenError } from '@directus/errors';
import type { NestedDeepQuery, Query, Relation, SchemaOverview } from '@directus/types';
import { getRelationInfo, isCollectionActive, isImplicitRelation, parseFilterFunctionPath } from '@directus/utils';
import type { RawAccess } from '../../../permissions/types.js';
import { VERSION_FIELD } from '../../../services/version-tables/constants.js';
import type { ChildNode, NestedCollectionNode, O2MNode } from '../../../types/index.js';
import { getCollectionFromSchema } from '../../../utils/schema/get-collection-from-schema.js';
import { splitFieldPath } from '../../../utils/split-field-path.js';
import { withShadowCollection } from '../../../versioning/schema.js';
import { getDeepQuery } from '../utils/get-deep-query.js';
import { getSort } from '../utils/get-sort.js';
import { convertWildcards } from './convert-wildcards.js';

interface CollectionScope {
	[collectionScope: string]: string[];
}

export interface ParseFieldsOptions {
	collection: string;
	query: Query;
	// Return version system fields as version nodes
	versioned: boolean;
}

export interface ParseFieldsContext {
	schema: SchemaOverview;
	// Relation this level was reached through
	parentRelation?: Relation;
	access: RawAccess | null;
}

/**
 * Builds the children of a collection's AST node from the requested fields. The wildcards of each level are expanded by
 * `convertWildcards` as it is reached.
 *
 * Relations to collections without read access are skipped, all other permissions are checked by `validateAst`.
 *
 * @returns The child nodes, in the order their root fields were first requested. Fields that are also requested as a
 * nested relation are only returned as the relation.
 * @throws ForbiddenError if a `field:collection` scope is used on a field that isn't an a2o
 */
export function parseFields(options: ParseFieldsOptions, context: ParseFieldsContext): ChildNode[] {
	const { access } = context;

	// On versioned reads, read access to the shadow table of a collection is enough
	const canRead = (collection: string) =>
		access === null ||
		(options.versioned ? withShadowCollection(context.schema, collection) : [collection]).some(
			(grantedBy) => (access?.read.get(grantedBy)?.length ?? 0) > 0,
		);

	const fields = convertWildcards(
		{ collection: options.collection, query: options.query, versioned: options.versioned },
		context,
	);

	// In request order, relations hold their slot as null until they are built
	const nodes = new Map<string, ChildNode | null>();

	const relationalStructure: Record<string, string[] | CollectionScope> = Object.create(null);

	for (const fieldKey of fields) {
		// Versioned rows always carry their `version_*` columns, so these aren't selected, only picked for the response.
		// Unknown keys fail in `validateAst`.
		// TODO-CEW: `directus_version.id` is returned as the id itself like `directus_version`, unlike `author.id` of an
		// m2o which returns `{ id }`. Keep the bare key as its own node if it should match m2o.
		if (options.versioned && (fieldKey === VERSION_FIELD || fieldKey.startsWith(`${VERSION_FIELD}.`))) {
			const versionField = fieldKey === VERSION_FIELD ? `${VERSION_FIELD}.id` : fieldKey;
			nodes.set(versionField, { type: 'version', fieldKey: versionField });
			continue;
		}

		let alias = false;
		let name = fieldKey;

		if (options.query.alias) {
			// check for field alias (is one of the key)
			if (name in options.query.alias) {
				alias = true;
				name = options.query.alias[fieldKey]!;
			}
		}

		// Normalize function calls to move relational prefixes outside the function.
		// e.g., json(m2m.data, color) → m2m.json(data, color)
		// This allows the standard relational handling below to process the traversal
		// uniformly for all functions (json, count, year, etc.).
		name = parseFilterFunctionPath(name);

		const isFunctionCall = name.includes('(') && name.includes(')');

		if (isFunctionCall) {
			const functionName = name.split('(')[0]!;
			const columnName = name.match(REGEX_BETWEEN_PARENS)![1]!;

			const foundField = context.schema.collections[options.collection]!.fields[columnName];

			// Create a FunctionFieldNode for relational count functions (count(related_items))
			if (functionName === 'count' && foundField && foundField.type === 'alias') {
				const foundRelation = context.schema.relations.find(
					(relation) => relation.related_collection === options.collection && relation.meta?.one_field === columnName,
				);

				if (foundRelation) {
					nodes.set(fieldKey, {
						type: 'functionField',
						name,
						fieldKey,
						query: {},
						relatedCollection: foundRelation.collection,
						whenCase: [],
						cases: [],
					});

					continue;
				}
			}

			// Create a FunctionFieldNode for direct (non-relational) json function calls
			if (functionName === 'json') {
				nodes.set(fieldKey, {
					type: 'functionField',
					name,
					fieldKey,
					query: {},
					relatedCollection: options.collection,
					whenCase: [],
					cases: [],
				});

				continue;
			}
		}

		const isRelationalFunctionCall = isFunctionCall && name.includes('.') && name.indexOf('.') < name.indexOf('(');

		const isRelational =
			(!isFunctionCall || isRelationalFunctionCall) &&
			(name.includes('.') ||
				// We'll always treat top level o2m fields as a related item. This is an alias field, otherwise it won't return
				// anything
				!!context.schema.relations.find(
					(relation) => relation.related_collection === options.collection && relation.meta?.one_field === name,
				));

		if (isRelational) {
			// For normalized function calls, split on the resolved name since
			// parseFilterFunctionPath may have moved relational segments outside
			// the function args (e.g., json(m2m.data, color) → m2m.json(data, color)).
			// For plain fields, split on fieldKey to preserve existing alias behavior.
			const parts = splitFieldPath(isFunctionCall ? name : fieldKey);

			let rootField = parts[0]!;
			let collectionScope: string | null = null;

			// a2o related collection scoped field selector `fields=sections.section_id:headings.title`
			if (rootField.includes(':')) {
				const [key, scope] = rootField.split(':');
				rootField = key!;
				collectionScope = scope!;
			}

			// Don't overwrite a regular field of the same key, it's returned if the relation is skipped
			if (!nodes.has(rootField)) nodes.set(rootField, null);

			if (rootField in relationalStructure === false) {
				if (collectionScope) {
					relationalStructure[rootField] = { [collectionScope]: [] };
				} else {
					relationalStructure[rootField] = [];
				}
			}

			if (parts.length > 1) {
				const childKey = parts.slice(1).join('.');

				if (collectionScope) {
					if (collectionScope in relationalStructure[rootField]! === false) {
						(relationalStructure[rootField] as CollectionScope)[collectionScope] = [];
					}

					(relationalStructure[rootField] as CollectionScope)[collectionScope]!.push(childKey);
				} else {
					(relationalStructure[rootField] as string[]).push(childKey);
				}
			}
		} else {
			if (name.includes(':')) {
				const [key, scope] = name.split(':') as [string, string];

				// Don't overwrite a regular field of the same key, it's returned if the relation is skipped
				if (!nodes.has(key)) nodes.set(key, null);

				if (key in relationalStructure === false) {
					relationalStructure[key] = { [scope]: [] };
				} else if (scope in (relationalStructure[key] as CollectionScope) === false) {
					(relationalStructure[key] as CollectionScope)[scope] = [];
				}

				continue;
			}

			nodes.set(fieldKey, { type: 'field', name, fieldKey, whenCase: [], alias });
		}
	}

	for (const [fieldKey, nestedFields] of Object.entries(relationalStructure)) {
		let fieldName = fieldKey;

		if (options.query.alias && fieldKey in options.query.alias) {
			fieldName = options.query.alias[fieldKey]!;
		}

		// Implicit $FOLLOW relations are only supported in filters, not as queryable fields
		if (isImplicitRelation(fieldName)) continue;

		const {
			relation,
			relationType,
			oppositeCollection: relatedCollection,
		} = getRelationInfo(context.schema.relations, options.collection, fieldName);

		// Scoped fields `field:collection` are only valid on a2o fields
		if (!Array.isArray(nestedFields) && relationType !== 'a2o') {
			// TODO-CEW: This should use createCollectionForbiddenError
			throw new ForbiddenError({
				reason: `You don't have permission to access a2o field "${fieldName}" in collection "${options.collection}" or it does not exist.`,
			});
		}

		if (!relation || !relationType || relationType === 'o2a') continue;

		let child: NestedCollectionNode | null = null;

		if (relationType === 'a2o') {
			// Active collections are skipped without read access. Inactive ones are skipped, unless requested through the
			// scope syntax `item:collection`, `validateAst` will reject them.
			const scopedCollections = Array.isArray(nestedFields) ? [] : Object.keys(nestedFields);

			const collections = relation.meta!.one_allowed_collections!.filter((collection) =>
				isCollectionActive(context.schema.collections[collection])
					? canRead(collection)
					: scopedCollections.includes(collection),
			);

			child = {
				type: 'a2o',
				names: collections,
				children: {},
				query: {},
				relatedKey: {},
				parentKey: getCollectionFromSchema(context.schema, options.collection).primary,
				fieldKey: fieldKey,
				relation: relation,
				cases: {},
				whenCase: [],
				versioned: options.versioned,
			};

			for (const relatedCollection of collections) {
				const childDeep = (options.query.deep?.[`${fieldKey}:${relatedCollection}`] ?? {}) as NestedDeepQuery;
				const childQuery = getDeepQuery(childDeep);

				child.children[relatedCollection] = parseFields(
					{
						collection: relatedCollection,
						query: {
							...options.query,
							fields: Array.isArray(nestedFields) ? nestedFields : (nestedFields[relatedCollection] ?? []),
							deep: childDeep,
							// Aliases of the parent level don't apply here, only those of the related level's deep query
							alias: childQuery['alias'] ?? {},
						},
						versioned: options.versioned,
					},
					{ ...context, parentRelation: relation },
				);

				child.query[relatedCollection] = childQuery;

				child.relatedKey[relatedCollection] = getCollectionFromSchema(context.schema, relatedCollection).primary;
			}
		} else if (relatedCollection) {
			if (!canRead(relatedCollection)) continue;

			const childDeep = (options.query.deep?.[fieldKey] ?? {}) as NestedDeepQuery;
			const childQuery = getDeepQuery(childDeep);

			child = {
				type: relationType,
				name: relatedCollection,
				fieldKey: fieldKey,
				parentKey: getCollectionFromSchema(context.schema, options.collection).primary,
				relatedKey: getCollectionFromSchema(context.schema, relatedCollection).primary,
				relation: relation,
				query: childQuery,
				children: parseFields(
					{
						collection: relatedCollection,
						query: {
							...options.query,
							fields: nestedFields as string[],
							deep: childDeep,
							// Aliases of the parent level don't apply here, only those of the related level's deep query
							alias: childQuery['alias'] ?? {},
						},
						versioned: options.versioned,
					},
					{ ...context, parentRelation: relation },
				),
				cases: [],
				whenCase: [],
				versioned: options.versioned,
			};

			if (isO2MNode(child)) {
				child.query.sort = getSort(
					{
						collection: relation.collection,
						query: child.query,
						relation,
						versioned: options.versioned,
					},
					context,
				);
			}

			if (isO2MNode(child) && child.query.group && child.query.group[0] !== relation.field) {
				// If a group by is used, the result needs to be grouped by the foreign key of the relation first, so results
				// are correctly grouped under the foreign key when extracting the grouped results from the nested queries.
				child.query.group.unshift(relation.field);
			}
		}

		if (child) {
			nodes.set(fieldKey, child);
		}
	}

	// Relations skipped above (no read access, not a relation, etc) never filled their reserved slot
	return [...nodes.values()].filter((node) => node !== null);
}

export function isO2MNode(node: NestedCollectionNode | null): node is O2MNode {
	return !!node && node.type === 'o2m';
}
