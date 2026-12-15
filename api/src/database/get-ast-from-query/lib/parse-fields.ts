import { REGEX_BETWEEN_PARENS } from '@directus/constants';
import { ForbiddenError } from '@directus/errors';
import type { Query, Relation, SchemaOverview } from '@directus/types';
import { getRelationInfo, isCollectionActive, isImplicitRelation, parseFilterFunctionPath } from '@directus/utils';
import { isEmpty } from 'lodash-es';
import type { Access } from '../../../services/items.js';
import { VERSION_FIELD } from '../../../services/version-tables/constants.js';
import type { ChildNode, NestedCollectionNode, O2MNode } from '../../../types/index.js';
import { splitFieldPath } from '../../../utils/split-field-path.js';
import { withShadowCollection } from '../../../versioning/schema.js';
import { getDeepQuery } from '../utils/get-deep-query.js';
import { getSort } from '../utils/get-sort.js';
import { convertWildcards } from './convert-wildcards.js';

interface CollectionScope {
	[collectionScope: string]: string[];
}

export interface ParseFieldsOptions {
	parentCollection: string;
	fields: string[] | null;
	query: Query;
	deep?: Record<string, any>;
	/**
	 * Split the version system fields off the fields of every level into a version node, and link the relations to
	 * versions by their reference column
	 */
	versioned: boolean;
}

export interface ParseFieldsContext {
	schema: SchemaOverview;
	parentRelation?: Relation;
	access: Access;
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
			(grantedBy) => (access?.get(grantedBy)?.read.length ?? 0) > 0,
		);

	const fields = options.fields
		? convertWildcards(
				{
					fields: options.fields,
					collection: options.parentCollection,
					alias: options.query.alias,
					backlink: options.query.backlink,
					versioned: options.versioned,
				},
				context,
			)
		: [];

	const children: ChildNode[] = [];

	const relationalStructure: Record<string, string[] | CollectionScope> = Object.create(null);

	const rootFieldIndex = new Map<string, number>();

	const trackRootFieldOrder = (key: string): number => {
		let index = rootFieldIndex.get(key);

		if (index === undefined) {
			index = rootFieldIndex.size;
			rootFieldIndex.set(key, index);
		}

		return index;
	};

	for (const fieldKey of fields) {
		// Version system fields are returned under `directus_version` instead of being selected, `directus_version`
		// itself requests its id. Keys that don't exist are rejected when the AST is validated.
		if (options.versioned && (fieldKey === VERSION_FIELD || fieldKey.startsWith(`${VERSION_FIELD}.`))) {
			const versionField = fieldKey === VERSION_FIELD ? `${VERSION_FIELD}.id` : fieldKey;
			children[trackRootFieldOrder(versionField)] = { type: 'version', fieldKey: versionField };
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

			const foundField = context.schema.collections[options.parentCollection]!.fields[columnName];

			// Create a FunctionFieldNode for relational count functions (count(related_items))
			if (functionName === 'count' && foundField && foundField.type === 'alias') {
				const foundRelation = context.schema.relations.find(
					(relation) =>
						relation.related_collection === options.parentCollection && relation.meta?.one_field === columnName,
				);

				if (foundRelation) {
					children[trackRootFieldOrder(fieldKey)] = {
						type: 'functionField',
						name,
						fieldKey,
						query: {},
						relatedCollection: foundRelation.collection,
						whenCase: [],
						cases: [],
					};

					continue;
				}
			}

			// Create a FunctionFieldNode for direct (non-relational) json function calls
			if (functionName === 'json') {
				children[trackRootFieldOrder(fieldKey)] = {
					type: 'functionField',
					name,
					fieldKey,
					query: {},
					relatedCollection: options.parentCollection,
					whenCase: [],
					cases: [],
				};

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
					(relation) => relation.related_collection === options.parentCollection && relation.meta?.one_field === name,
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

			trackRootFieldOrder(rootField);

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

				trackRootFieldOrder(key);

				if (key in relationalStructure === false) {
					relationalStructure[key] = { [scope]: [] };
				} else if (scope in (relationalStructure[key] as CollectionScope) === false) {
					(relationalStructure[key] as CollectionScope)[scope] = [];
				}

				continue;
			}

			children[trackRootFieldOrder(fieldKey)] = { type: 'field', name, fieldKey, whenCase: [], alias };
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
		} = getRelationInfo(context.schema.relations, options.parentCollection, fieldName);

		// Scoped fields `field:collection` are only valid on a2o fields
		if (!Array.isArray(nestedFields) && relationType !== 'a2o') {
			// TODO-CEW: This should use createCollectionForbiddenError
			throw new ForbiddenError({
				reason: `You don't have permission to access a2o field "${fieldName}" in collection "${options.parentCollection}" or it does not exist.`,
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
				parentKey: context.schema.collections[options.parentCollection]!.primary,
				fieldKey: fieldKey,
				relation: relation,
				cases: {},
				whenCase: [],
				versioned: options.versioned,
			};

			for (const relatedCollection of collections) {
				const collectionDeep = options.deep?.[`${fieldKey}:${relatedCollection}`];

				const childQuery = { ...options.query };

				// resolve nested aliases against the related collection, same as the m2o/o2m branch below
				const deepAlias = getDeepQuery(collectionDeep || {})?.['alias'];

				// reset alias to empty if none are present
				childQuery.alias = isEmpty(deepAlias) ? {} : deepAlias;

				child.children[relatedCollection] = parseFields(
					{
						parentCollection: relatedCollection,
						fields: Array.isArray(nestedFields) ? nestedFields : nestedFields[relatedCollection] || [],
						query: childQuery,
						deep: collectionDeep,
						versioned: options.versioned,
					},
					{ ...context, parentRelation: relation },
				);

				child.query[relatedCollection] = getDeepQuery(collectionDeep || {});

				child.relatedKey[relatedCollection] = context.schema.collections[relatedCollection]!.primary;
			}
		} else if (relatedCollection) {
			if (!canRead(relatedCollection)) continue;

			const childQuery = { ...options.query };

			// update query alias for children parseFields
			const deepAlias = getDeepQuery(options.deep?.[fieldKey] || {})?.['alias'];

			// reset alias to empty if none are present
			childQuery.alias = isEmpty(deepAlias) ? {} : deepAlias;

			child = {
				type: relationType,
				name: relatedCollection,
				fieldKey: fieldKey,
				parentKey: context.schema.collections[options.parentCollection]!.primary,
				relatedKey: context.schema.collections[relatedCollection]!.primary,
				relation: relation,
				query: getDeepQuery(options.deep?.[fieldKey] || {}),
				children: parseFields(
					{
						parentCollection: relatedCollection,
						fields: nestedFields as string[],
						query: childQuery,
						deep: options.deep?.[fieldKey] || {},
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
			children[trackRootFieldOrder(fieldKey)] = child;
		}
	}

	// Deduplicate any children fields that are included both as a regular field, and as a nested m2o field
	// Version nodes are keyed by their system key, which may equal a regular field's key
	const nestedCollectionNodes = children.filter(
		(childNode) => childNode.type !== 'field' && childNode.type !== 'version',
	);

	return children.filter((childNode) => {
		const existsAsNestedRelational = !!nestedCollectionNodes.find(
			(nestedCollectionNode) => childNode.fieldKey === nestedCollectionNode.fieldKey,
		);

		if (childNode.type === 'field' && existsAsNestedRelational) return false;

		return true;
	});
}

export function isO2MNode(node: NestedCollectionNode | null): node is O2MNode {
	return !!node && node.type === 'o2m';
}
