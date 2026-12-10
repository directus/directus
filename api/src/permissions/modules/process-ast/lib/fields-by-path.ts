import { getRelationInfo, isImplicitRelation } from '@directus/utils';
import { uniq } from 'lodash-es';
import { VERSION_FIELD } from '../../../../services/version-tables/constants.js';
import type { AST } from '../../../../types/ast.js';
import { extractFunctionName } from '../../../../utils/extract-function-name.js';
import { parseFilterKey } from '../../../../utils/parse-filter-key.js';
import { isVersionSystemField } from '../../../../versioning/fields.js';
import { getVersionedQueryShadows } from '../../../../versioning/query.js';
import type { Context } from '../../../types.js';
import { getUnaliasedFieldKey } from '../../../utils/get-unaliased-field-key.js';
import type { CollectionKey, FieldKey, QueryPath } from '../types.js';
import { extractPathsFromQuery } from '../utils/extract-paths-from-query.js';
import { createFieldsForbiddenError } from '../utils/validate-path/create-error.js';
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
	/** The fields of the versioned level read at the path, which reads versions from a shadow table */
	versioned?: VersionedLevel;
};

/**
 * Fields of a versioned level that has a shadow table, kept apart from the fields other levels' queries read on its path,
 * which are validated like any other. Its rows are the live items and their versions, which the cases restrict to the
 * ones the live collection and the shadow table grant access to respectively.
 */
export type VersionedLevel = {
	shadow: CollectionKey;
	/** Selected fields, granted by the live collection or the shadow table, as rows without access return them as null */
	selected: Set<FieldKey>;
	/**
	 * Fields of the level's own query, by group. They're used on every row, so require access on both: the shadow entry
	 * validates them for the versions, and the live collection only does when the live items can be read at all.
	 */
	query: { [group in FieldMapGroup]?: Set<FieldKey> };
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
 *
 * Versioned levels also add the shadow tables their query reads, see `Entry['shadow']`, and keep their own fields
 * apart, see `Entry['versioned']`.
 */
export function getFieldsByPath(ast: AST, context: Context): FieldsByPath {
	const { schema } = context;
	const fieldMap: FieldsByPath = new Map();

	for (const { path, collection, children, query, versioned } of walkAst(ast)) {
		const shadow = versioned ? schema.versioning?.[collection]?.shadow?.collection : undefined;
		const level = shadow ? addVersionedLevel(fieldMap, path, collection, shadow) : null;
		const fields = level ? level.selected : addPathToFieldMap(fieldMap, 'action', path, collection);

		for (const child of children) {
			if (child.type === 'version') {
				addVersionField(fields, child.fieldKey, path, collection);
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

				const partPath = [...path, ...stack];

				const partFields =
					level && index === 0
						? (level.query[group] ??= new Set())
						: addPathToFieldMap(fieldMap, group, partPath, collectionContext);

				// Version system fields aren't relations, their key is the last part of the path
				if (versioned && field === VERSION_FIELD) {
					// undefined means it's a filter like { directus_version: { _null: true } }
					const versionField =
						queryPath[index + 1] === undefined ? VERSION_FIELD : `${VERSION_FIELD}.${queryPath[index + 1]}`;

					addVersionField(partFields, versionField, partPath, collectionContext);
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

		if (!versioned) continue;

		for (const [shadow, fields] of getVersionedQueryShadows(collection, query, context)) {
			const entry = getEntry(fieldMap, [...path, shadow], shadow);
			entry.shadow = true;
			entry.read = new Set([...(entry.read ?? []), ...fields]);
		}
	}

	return fieldMap;
}

/**
 * Add a version system field, throwing like `validatePathExistence` for keys that don't exist, and for
 * `directus_version` itself. They have to be rejected before the shadows of the level are collected, as rewriting its
 * query maps the keys to columns, which throws a less specific error.
 */
function addVersionField(fields: Set<FieldKey>, field: FieldKey, path: QueryPath, collection: CollectionKey) {
	if (!isVersionSystemField(field)) {
		throw createFieldsForbiddenError(path.join('.'), collection, [field]);
	}

	fields.add(field);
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

function addVersionedLevel(
	fieldMap: FieldsByPath,
	path: QueryPath,
	collection: CollectionKey,
	shadow: CollectionKey,
): VersionedLevel {
	return (getEntry(fieldMap, path, collection).versioned ??= { shadow, selected: new Set(), query: {} });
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
