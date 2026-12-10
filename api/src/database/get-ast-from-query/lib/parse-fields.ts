import { REGEX_BETWEEN_PARENS } from '@directus/constants';
import { ForbiddenError } from '@directus/errors';
import type { Accountability, Query, Relation, SchemaOverview } from '@directus/types';
import { getRelationInfo, isCollectionActive, isImplicitRelation, parseFilterFunctionPath } from '@directus/utils';
import type { Knex } from 'knex';
import { isEmpty } from 'lodash-es';
import { fetchPermissions } from '../../../permissions/lib/fetch-permissions.js';
import { fetchPolicies } from '../../../permissions/lib/fetch-policies.js';
import { assertCollectionActive } from '../../../permissions/modules/assert-collection-active/assert-collection-active.js';
import { VERSION_FIELD } from '../../../services/version-tables/constants.js';
import type { ChildNode, NestedCollectionNode, O2MNode } from '../../../types/index.js';
import { splitFieldPath } from '../../../utils/split-field-path.js';
import { withShadowCollection } from '../../../versioning/schema.js';
import { getAllowedSort } from '../utils/get-allowed-sort.js';
import { getDeepQuery } from '../utils/get-deep-query.js';
import { convertWildcards } from './convert-wildcards.js';

interface CollectionScope {
	[collectionScope: string]: string[];
}

export interface ParseFieldsOptions {
	accountability: Accountability | null;
	parentCollection: string;
	fields: string[] | null;
	query: Query;
	deep?: Record<string, any>;
	/**
	 * Split the version system fields off the fields of every level into a version node, and link the relations to
	 * versions by their reference column
	 */
	versioned?: boolean | undefined;
}

export interface ParseFieldsContext {
	schema: SchemaOverview;
	knex: Knex;
	parentRelation?: Relation;
}

export async function parseFields(options: ParseFieldsOptions, context: ParseFieldsContext): Promise<ChildNode[]> {
	const fields = options.fields
		? await convertWildcards(
				{
					fields: options.fields,
					collection: options.parentCollection,
					alias: options.query.alias,
					accountability: options.accountability,
					backlink: options.query.backlink,
					versioned: options.versioned,
				},
				context,
			)
		: [];

	const children: ChildNode[] = [];

	const policies =
		options.accountability && options.accountability.admin === false
			? await fetchPolicies(options.accountability, context)
			: null;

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
			throw new ForbiddenError({
				reason: `You don't have permission to access a2o field "${fieldName}" in collection "${options.parentCollection}" or it does not exist.`,
			});
		}

		if (!relation || !relationType || relationType === 'o2a') continue;

		let child: NestedCollectionNode | null = null;

		if (relationType === 'a2o') {
			// Scoped fields `item:collection` are object with the collection as key.
			// Explicitly requested inactive collections get rejected.
			if (!Array.isArray(nestedFields)) {
				for (const scopedCollection of Object.keys(nestedFields)) {
					// Skip non-existent collections
					if (scopedCollection in context.schema.collections === false) continue;

					await assertCollectionActive(
						{ accountability: options.accountability, action: 'read', collection: scopedCollection },
						context,
					);
				}
			}

			let allowedCollections = relation.meta!.one_allowed_collections!.filter((collection) =>
				isCollectionActive(context.schema.collections[collection]),
			);

			if (options.accountability && options.accountability.admin === false && policies) {
				const readCollections = (collection: string) =>
					options.versioned ? withShadowCollection(context.schema, collection) : collection;

				const permissions = await fetchPermissions(
					{
						action: 'read',
						collections: allowedCollections.flatMap(readCollections),
						policies: policies,
						accountability: options.accountability,
					},
					context,
				);

				allowedCollections = allowedCollections.filter((collection) =>
					permissions.some((permission) => readCollections(collection).includes(permission.collection)),
				);
			}

			child = {
				type: 'a2o',
				names: allowedCollections,
				children: {},
				query: {},
				relatedKey: {},
				parentKey: context.schema.collections[options.parentCollection]!.primary,
				fieldKey: fieldKey,
				relation: relation,
				cases: {},
				whenCase: [],
			};

			for (const relatedCollection of allowedCollections) {
				const collectionDeep = options.deep?.[`${fieldKey}:${relatedCollection}`];

				const childQuery = { ...options.query };

				// resolve nested aliases against the related collection, same as the m2o/o2m branch below
				const deepAlias = getDeepQuery(collectionDeep || {})?.['alias'];

				// reset alias to empty if none are present
				childQuery.alias = isEmpty(deepAlias) ? {} : deepAlias;

				child.children[relatedCollection] = await parseFields(
					{
						parentCollection: relatedCollection,
						fields: Array.isArray(nestedFields) ? nestedFields : nestedFields[relatedCollection] || [],
						query: childQuery,
						deep: collectionDeep,
						accountability: options.accountability,
						versioned: options.versioned,
					},
					{ ...context, parentRelation: relation },
				);

				child.query[relatedCollection] = getDeepQuery(collectionDeep || {});

				child.relatedKey[relatedCollection] = context.schema.collections[relatedCollection]!.primary;
			}
		} else if (relatedCollection) {
			if (options.accountability && options.accountability.admin === false && policies) {
				const permissions = await fetchPermissions(
					{
						action: 'read',
						collections: options.versioned
							? withShadowCollection(context.schema, relatedCollection)
							: [relatedCollection],
						policies: policies,
						accountability: options.accountability,
					},
					context,
				);

				// Skip related collection if no permissions
				if (permissions.length === 0) {
					continue;
				}
			}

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
				children: await parseFields(
					{
						parentCollection: relatedCollection,
						fields: nestedFields as string[],
						query: childQuery,
						deep: options.deep?.[fieldKey] || {},
						accountability: options.accountability,
						versioned: options.versioned,
					},
					{ ...context, parentRelation: relation },
				),
				cases: [],
				whenCase: [],
			};

			if (isO2MNode(child) && !child.query.sort) {
				child.query.sort = await getAllowedSort(
					{
						collection: relation.collection,
						relation,
						accountability: options.accountability,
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

		if (child && options.versioned) child.versioned = true;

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
