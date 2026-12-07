import { getRelationInfo, isImplicitRelation } from '@directus/utils';
import { uniq } from 'lodash-es';
import { VERSION_FIELD } from '../../../../services/version-tables/constants.js';
import type { AST } from '../../../../types/ast.js';
import { extractFunctionName } from '../../../../utils/extract-function-name.js';
import { parseFilterKey } from '../../../../utils/parse-filter-key.js';
import { getVersionedQueryShadows } from '../../../../versioning/query.js';
import type { Context } from '../../../types.js';
import { getUnaliasedFieldKey } from '../../../utils/get-unaliased-field-key.js';
import type { CollectionKey, FieldKey, QueryPath } from '../types.js';
import { extractPathsFromQuery } from '../utils/extract-paths-from-query.js';
import { walkAst } from '../utils/get-ast-levels.js';

/**
 * Collection of a query path and its fields, by the permissions they're validated against.
 *
 * - `undefined`: the group doesn't use the path, so it isn't validated against the group's permissions
 * - empty set: the group uses the path without any of its fields, like relational counts or `$FOLLOW` relations. The
 *   collection still has to exist, be active and have permissions for the group.
 */
export type FieldMapEntry = {
	collection: CollectionKey;
	/** Fetched fields and fields of `aggregate`/`group`, which require permission for the action of the request */
	action?: Set<FieldKey>;
	/** Fields only used in `filter`/`sort`, which require read permission whatever the action is */
	read?: Set<FieldKey>;
	/**
	 * Shadow tables a versioned level reads its version rows from, and the versions its filters reach, by the fields it
	 * reads from them. These require read permission, but aren't collections of the schema.
	 */
	shadows?: Map<CollectionKey, Set<FieldKey>>;
};

export type FieldMapGroup = 'action' | 'read';

/** Fields touched by an AST, by dot-notation query path, f.e. `category.created_by` */
export type FieldMap = Map<string, FieldMapEntry>;

/**
 * Collect the fields each level of the AST touches through its children and its query, to validate them against the
 * schema and the permissions before the AST is run.
 *
 * For example, `fields=title,author.name&filter[category][name][_eq]=News` on `articles` results in:
 *
 * ```
 * ''         → articles   { action: { title, author }, read: { category } }
 * 'author'   → authors    { action: { name } }
 * 'category' → categories { read: { name } }
 * ```
 */
export function getFieldsByPath(ast: AST, context: Context): FieldMap {
	const { schema } = context;
	const fieldMap: FieldMap = new Map();

	for (const { path, collection, children, query, versioning } of walkAst(ast)) {
		const fields = addPathToFieldMap(fieldMap, 'action', path, collection);

		for (const child of children) {
			fields.add(getUnaliasedFieldKey(child));

			// Relational counts read the related o2m collection, whose permissions are needed for the cases of the count
			if (child.type === 'functionField' && extractFunctionName(child.name) !== 'json') {
				addPathToFieldMap(fieldMap, 'action', [...path, child.fieldKey], child.relatedCollection);
			}
		}

		if (versioning) {
			fieldMap.get(path.join('.'))!.shadows = getVersionedQueryShadows(collection, query ?? {}, context);
		}

		if (!query) continue;

		const { actionPaths, readPaths } = extractPathsFromQuery(query);

		const groupedPaths = [
			...actionPaths.map((queryPath) => ['action', queryPath] as const),
			...readPaths.map((queryPath) => ['read', queryPath] as const),
		];

		// Follow each query path through the relations, adding each part to its collection
		for (const [group, queryPath] of groupedPaths) {
			const stack: FieldKey[] = [];
			let collectionContext = collection;

			for (const part of queryPath) {
				// a2o parts are scoped to a related collection, `item:pages`
				const [field, a2oCollection] = part.split(':') as [string, string | undefined];

				// Version system fields aren't fields of the collection, they're read from the shadow tables
				if (versioning && field === VERSION_FIELD) break;

				const partFields = addPathToFieldMap(fieldMap, group, [...path, ...stack], collectionContext);

				// $FOLLOW isn't a field, its relation is accounted for from the related collection
				if (!isImplicitRelation(part)) partFields.add(parseFilterKey(field).fieldName);

				const relatedCollection =
					a2oCollection ?? getRelationInfo(schema.relations, collectionContext, part).oppositeCollection;

				if (!relatedCollection) continue;

				collectionContext = relatedCollection;
				stack.push(part);
			}
		}
	}

	return fieldMap;
}

/**
 * Add the path to the group if it isn't yet, and return the group's fields of the path
 */
export function addPathToFieldMap(
	fieldMap: FieldMap,
	group: FieldMapGroup,
	path: QueryPath,
	collection: CollectionKey,
): Set<FieldKey> {
	const key = path.join('.');
	let entry = fieldMap.get(key);

	if (!entry) {
		entry = { collection };
		fieldMap.set(key, entry);
	}

	return (entry[group] ??= new Set());
}

export function collectionsInFieldMap(fieldMap: FieldMap): CollectionKey[] {
	return uniq([...fieldMap.values()].map(({ collection }) => collection));
}

export function shadowsInFieldMap(fieldMap: FieldMap): CollectionKey[] {
	return uniq([...fieldMap.values()].flatMap(({ shadows }) => [...(shadows?.keys() ?? [])]));
}
