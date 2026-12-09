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
import { walkAst } from '../utils/walk-ast.js';

/**
 * Collection of a query path and its fields, by the permissions they're validated against.
 *
 * Version system fields of versioned levels are fields of their groups as well, `directus_version.<key>`, or
 * `directus_version` itself when used without a key. They aren't fields of the collection and require no field
 * permissions, but their collection still has to be accessible.
 *
 * - `undefined`: the group doesn't use the path, so it isn't validated against the group's permissions
 * - empty set: the group uses the path without any of its fields, like relational counts or `$FOLLOW` relations. The
 *   collection still has to exist, be active and have permissions for the group.
 */
type Entry = {
	collection: CollectionKey;
	/** Selected fields and fields of `aggregate`/`group`, which require permission for the action of the request */
	action?: Set<FieldKey>;
	/** Fields used in `filter`/`sort`, which require read permission irrespective of the action */
	read?: Set<FieldKey>;
	/**
	 * The collection is a shadow table a versioned level reads its version rows from, or one of the versions its filters
	 * reach. Shadow tables aren't collections of the schema, so they're only validated against the permissions. Their
	 * paths are the path of the level followed by the shadow table.
	 */
	shadow?: true;
};

export type FieldMapGroup = 'action' | 'read';

/** Fields touched by an AST, by dot-notation query path, f.e. `category.created_by` */
export type FieldsByPath = Map<string, Entry>;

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
export function getFieldsByPath(ast: AST, context: Context): FieldsByPath {
	const { schema } = context;
	const fieldMap: FieldsByPath = new Map();

	for (const { path, collection, children, query, versioned } of walkAst(ast)) {
		const fields = addPathToFieldMap(fieldMap, 'action', path, collection);

		for (const child of children) {
			if (child.type === 'version') {
				fields.add(toVersionField(child.fieldKey));
				continue;
			}

			const fieldKey = getUnaliasedFieldKey(child);
			fields.add(fieldKey);

			// Relational counts read the related o2m collection, whose permissions are needed for the cases of the count
			if (child.type === 'functionField' && extractFunctionName(child.name) !== 'json') {
				addPathToFieldMap(fieldMap, 'action', [...path, fieldKey], child.relatedCollection);
			}
		}

		const { actionPaths, readPaths } = extractPathsFromQuery(query);

		const groupedPaths = [
			...actionPaths.map((queryPath) => ['action', queryPath] as const),
			...readPaths.map((queryPath) => ['read', queryPath] as const),
		];

		// Follow each query path through the relations, adding each part to its collection
		for (const [group, queryPath] of groupedPaths) {
			const stack: FieldKey[] = [];
			let collectionContext = collection;

			for (const [index, part] of queryPath.entries()) {
				// a2o parts are scoped to a related collection, `item:pages`
				const [field, a2oCollection] = part.split(':') as [string, string | undefined];

				const partFields = addPathToFieldMap(fieldMap, group, [...path, ...stack], collectionContext);

				// Version system fields aren't relations, their key is the last part of the path
				if (versioned && field === VERSION_FIELD) {
					partFields.add(toVersionField(queryPath[index + 1]));
					break;
				}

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
 * Add the shadow tables each versioned level of the AST reads, with the fields it reads from them, which require read
 * permission. Only after the version system fields are validated, as rewriting the query for the shadows maps them to
 * columns, which throws for keys that don't exist.
 */
export function addShadowsToFieldMap(fieldMap: FieldsByPath, ast: AST, context: Context) {
	for (const { path, collection, query, versioned } of walkAst(ast)) {
		if (!versioned) continue;

		for (const [shadow, fields] of getVersionedQueryShadows(collection, query, context)) {
			const entry = getEntry(fieldMap, [...path, shadow], shadow);
			entry.shadow = true;
			entry.read = new Set([...(entry.read ?? []), ...fields]);
		}
	}
}

/**
 * Add the path to the group if it isn't yet, and return the group's fields of the path.
 */
export function addPathToFieldMap(
	fieldMap: FieldsByPath,
	group: FieldMapGroup,
	path: QueryPath,
	collection: CollectionKey,
): Set<FieldKey> {
	return (getEntry(fieldMap, path, collection)[group] ??= new Set());
}

/**
 * Field of a key of `directus_version`, `directus_version` itself for `undefined`
 */
function toVersionField(key: string | undefined) {
	return key === undefined ? VERSION_FIELD : `${VERSION_FIELD}.${key}`;
}

/**
 * Entry of the path, added if it isn't yet.
 *
 * Paths are built from real field names, so the schema alone decides their collection. A different collection for an
 * existing path would validate fields against the wrong permissions, so it throws.
 */
function getEntry(fieldMap: FieldsByPath, path: QueryPath, collection: CollectionKey): Entry {
	const key = path.join('.');
	let entry = fieldMap.get(key);

	if (!entry) {
		entry = { collection };
		fieldMap.set(key, entry);
	} else if (entry.collection !== collection) {
		throw new Error(
			`Query path "${key}" resolves to collection "${collection}", but is already mapped to "${entry.collection}"`,
		);
	}

	return entry;
}

/**
 * Collections of all paths, including shadow tables
 */
export function collectionsInFieldMap(fieldMap: FieldsByPath): CollectionKey[] {
	return uniq([...fieldMap.values()].map(({ collection }) => collection));
}
