import type { PermissionsAction, Query, SchemaOverview } from '@directus/types';
import { getRelationInfo, isImplicitRelation } from '@directus/utils';
import { VERSION_FIELD } from '../../../../services/version-tables/constants.js';
import type { AST } from '../../../../types/ast.js';
import { extractFunctionName } from '../../../../utils/extract-function-name.js';
import { parseFilterKey } from '../../../../utils/parse-filter-key.js';
import type { CollectionKey, FieldKey } from '../../../types.js';
import { extractPathsFromQuery } from '../../../utils/extract-paths-from-query.js';
import { getUnaliasedFieldKey } from '../../../utils/get-unaliased-field-key.js';
import { walkAst } from '../utils/walk-ast.js';

/**
 * Fields the rules of a collection have to grant at a query path, for `action`.
 *
 * An empty set requires access to the collection without any of its fields, like relational counts or `$FOLLOW`
 * relations.
 */
export type AccessRequirement<A extends PermissionsAction = PermissionsAction> = {
	/** Dot-notation query path the fields are read at, f.e. `author.avatar`, named in errors */
	path: string;
	/** Collection the fields belong to, named in errors */
	collection: CollectionKey;
	/**
	 * The action of the request for selected fields and fields of `aggregate`/`group`, which are returned by the request;
	 * `read` for fields only used to find the items, in `filter`/`sort`
	 */
	action: 'read' | A;
	/** Fields of `collection`; version system fields `directus_version.<key>` only require access to the collection */
	fields: FieldKey[];
	/**
	 * Whether the rows at the path include versions, read with the rules of the shadow table of `collection`, so either
	 * may grant the fields
	 */
	versioned: boolean;
};

export interface GetAccessRequirementsOptions<A extends PermissionsAction = PermissionsAction> {
	/** Action of the request */
	action: A;
}

/**
 * Collect the fields each level of the AST touches through its children and its query, to validate them against the
 * schema and the access before the AST is run: one requirement for the selected fields of each level, and one for each
 * part of the paths of its query. They aren't deduplicated, the same field may be required more than once.
 *
 * For example, `fields=title,author.name&filter[category][name][_eq]=News` on `articles` requires, for an `update`:
 *
 * ```
 * ''         articles   update [title, author]
 * ''         articles   read   [category]
 * 'category' categories read   [name]
 * 'author'   authors    update [name]
 * ```
 *
 * Requirements on the rows of versioned levels, and on the versions their filters reach through version references, are
 * `versioned`.
 *
 * Version system fields of versioned levels are fields as well, `directus_version.<key>`, or `directus_version` itself
 * when used without a key, which `validatePathExistence` rejects. They aren't fields of the collection and require no
 * field permissions.
 */
export function getAccessRequirements<A extends PermissionsAction>(
	ast: AST,
	options: GetAccessRequirementsOptions<A>,
	context: { schema: SchemaOverview },
): AccessRequirement<A>[] {
	const { schema } = context;
	const requirements: AccessRequirement<A>[] = [];

	for (const { path, collection, children, query, versioned } of walkAst(ast)) {
		requirements.push({
			path: path.join('.'),
			collection,
			action: options.action,
			// Keep version keys as is so we can identify and skip their checks
			fields: children.map((child) => (child.type === 'version' ? child.fieldKey : getUnaliasedFieldKey(child))),
			versioned,
		});

		for (const child of children) {
			// Relational counts read the related o2m collection, whose permissions are needed for the cases of the count
			if (child.type === 'functionField' && extractFunctionName(child.name) !== 'json') {
				requirements.push({
					path: [...path, getUnaliasedFieldKey(child)].join('.'),
					collection: child.relatedCollection,
					action: options.action,
					fields: [],
					versioned: false,
				});
			}
		}

		for (const { action, queryPath, isFilter } of getQueryPaths(query, options.action)) {
			const stack: FieldKey[] = [];
			let collectionContext = collection;
			// Whether the rows at the current part include versions
			let versions = versioned;

			for (const [index, part] of queryPath.entries()) {
				// a2o parts are scoped to a related collection, `item:pages`
				const [field, a2oCollection] = part.split(':') as [string, string | undefined];
				const partPath = [...path, ...stack].join('.');

				// Version system fields aren't relations, their key is the last part of the path
				if (versioned && field === VERSION_FIELD) {
					const key = queryPath[index + 1];

					// undefined means it's a filter like { directus_version: { _null: true } }
					const versionField = key === undefined ? VERSION_FIELD : `${VERSION_FIELD}.${key}`;

					requirements.push({
						path: partPath,
						collection: collectionContext,
						action,
						fields: [versionField],
						versioned: versions,
					});

					break;
				}

				// $FOLLOW isn't a field, its relation is accounted for from the related collection
				const fieldName = isImplicitRelation(part) ? null : parseFilterKey(field).fieldName;

				requirements.push({
					path: partPath,
					collection: collectionContext,
					action,
					fields: fieldName ? [fieldName] : [],
					versioned: versions,
				});

				// Filters on related items match the versions referenced by version rows as well, see `rewriteField`.
				// Conditions on the field itself and other paths only use the live items.
				const reference = schema.versioning?.[collectionContext]?.references[field];
				versions = Boolean(versions && isFilter && reference);

				const relatedCollection =
					a2oCollection ?? getRelationInfo(schema.relations, collectionContext, part).oppositeCollection;

				if (!relatedCollection) continue;

				collectionContext = relatedCollection;
				stack.push(part);
			}
		}
	}

	return requirements;
}

/**
 * Paths of the query with the action they're checked against: `read` for the ones that only find the items, filters
 * apart from the other read paths as only they match referenced versions
 */
function getQueryPaths<A extends PermissionsAction>(query: Query, action: A) {
	const { filter, ...rest } = query;
	const { actionPaths, readPaths } = extractPathsFromQuery(rest);
	const filterPaths = filter ? extractPathsFromQuery({ filter }).readPaths : [];

	return [
		...filterPaths.map((queryPath) => ({ action: 'read' as const, queryPath, isFilter: true })),
		...readPaths.map((queryPath) => ({ action: 'read' as const, queryPath, isFilter: false })),
		...actionPaths.map((queryPath) => ({ action, queryPath, isFilter: false })),
	];
}
