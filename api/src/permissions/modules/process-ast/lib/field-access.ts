import type { Query } from '@directus/types';
import { getRelationInfo, isImplicitRelation } from '@directus/utils';
import { VERSION_FIELD } from '../../../../services/version-tables/constants.js';
import type { AST } from '../../../../types/ast.js';
import { extractFunctionName } from '../../../../utils/extract-function-name.js';
import { parseFilterKey } from '../../../../utils/parse-filter-key.js';
import type { Context } from '../../../types.js';
import { extractPathsFromQuery } from '../../../utils/extract-paths-from-query.js';
import { getUnaliasedFieldKey } from '../../../utils/get-unaliased-field-key.js';
import type { AccessRequirement, AccessRule, CollectionKey, FieldKey, PermissionAction, QueryPath } from '../types.js';
import { walkAst } from '../utils/walk-ast.js';
import { getPublishedVersionShadow, getReferencedShadow, getVersionedLevelRules } from './versioned-access.js';

type Requirements = Map<string, AccessRequirement>;

/**
 * Collect the fields each level of the AST touches through its children and its query, to validate them against the
 * schema and the permissions before the AST is run.
 *
 * For example, `fields=title,author.name&filter[category][name][_eq]=News` on `articles` requires:
 *
 * ```
 * ''         articles   action { title, author }, read { category }
 * 'author'   authors    action { name }
 * 'category' categories read { name }
 * ```
 *
 * Versioned levels apply the rules of `getVersionedLevelRules` to their selected fields and the fields of their own
 * query. Their query also reads shadow tables, which aren't collections of the schema, so they're only required for the
 * permissions and skipped by `validatePathExistence`, named in errors with the path of the level: their own one, the ones of the versions their filters
 * reference (see `getReferencedShadow`) and the ones of the published versions of live rows whose version system fields are used.
 *
 * Version system fields of versioned levels are fields as well, `directus_version.<key>`, or `directus_version` itself
 * when used without a key, which `validatePathExistence` rejects. They aren't fields of the collection and require no
 * field permissions.
 */
export function getFieldAccess(ast: AST, context: Context): AccessRequirement[] {
	const { schema } = context;
	const requirements: Requirements = new Map();

	const addRequirement = (path: QueryPath, collection: CollectionKey, checkedAs: PermissionAction, rule?: AccessRule) =>
		requireFields(requirements, path, collection, checkedAs, rule);

	for (const { path, collection, children, query, versioned } of walkAst(ast)) {
		const rules = getVersionedLevelRules(collection, versioned, context);
		const fields = addRequirement(path, collection, 'action', rules?.selected);

		for (const child of children) {
			if (child.type === 'version') {
				fields.add(child.fieldKey);
				continue;
			}

			const fieldKey = getUnaliasedFieldKey(child);
			fields.add(fieldKey);

			// Relational counts read the related o2m collection, whose permissions are needed for the cases of the count
			if (child.type === 'functionField' && extractFunctionName(child.name) !== 'json') {
				addRequirement([...path, fieldKey], child.relatedCollection, 'action');
			}
		}

		const versioning = versioned ? schema.versioning?.[collection] : undefined;
		const ownShadow = versioning?.shadow?.collection ?? null;

		if (ownShadow) addRequirement(path, ownShadow, 'read');

		for (const { checkedAs, queryPath, isFilter } of getQueryPaths(query)) {
			const stack: FieldKey[] = [];
			let collectionContext = collection;
			// Shadow table the versions at the current part are read from, `null` on live rows
			let shadow = ownShadow;

			for (const [index, part] of queryPath.entries()) {
				// a2o parts are scoped to a related collection, `item:pages`
				const [field, a2oCollection] = part.split(':') as [string, string | undefined];

				const partPath = [...path, ...stack];

				const partFields = addRequirement(
					partPath,
					collectionContext,
					checkedAs,
					index === 0 ? rules?.query : undefined,
				);

				// Version system fields aren't relations, their key is the last part of the path
				if (versioned && field === VERSION_FIELD) {
					const key = queryPath[index + 1];

					// undefined means it's a filter like { directus_version: { _null: true } }
					partFields.add(key === undefined ? VERSION_FIELD : `${VERSION_FIELD}.${key}`);

					// They're columns of the rows of the level and of versions, but not of live related rows
					const published = index > 0 ? getPublishedVersionShadow(collectionContext, key, isFilter, context) : null;
					if (published) addRequirement(path, published, 'read');

					break;
				}

				// $FOLLOW isn't a field, its relation is accounted for from the related collection
				if (!isImplicitRelation(part)) {
					const fieldName = parseFilterKey(field).fieldName;

					partFields.add(fieldName);
					if (shadow) addRequirement(path, shadow, 'read').add(fieldName);
				}

				const relatedCollection =
					a2oCollection ?? getRelationInfo(schema.relations, collectionContext, part).oppositeCollection;

				// Filters on the related item match its referenced versions as well, conditions on the field itself don't.
				// References are looked up on the rows of the level, then on the versions the path references.
				const rows = index === 0 ? versioning?.union.collection : shadow;
				const followsReference = rows && isFilter && index < queryPath.length - 1;

				shadow = followsReference ? getReferencedShadow(rows, collectionContext, part, context) : null;

				if (shadow) addRequirement(path, shadow, 'read');

				if (!relatedCollection) continue;

				collectionContext = relatedCollection;
				stack.push(part);
			}
		}
	}

	return [...requirements.values()];
}

/**
 * Paths of the query with the permissions they are checked against, filters apart from the other read paths as only
 * they match referenced versions
 */
function getQueryPaths(query: Query) {
	const { filter, ...rest } = query;
	const { actionPaths, readPaths } = extractPathsFromQuery(rest);

	return [
		...extractPathsFromQuery(filter ? { filter } : {}).readPaths.map((queryPath) => ({
			checkedAs: 'read' as const,
			queryPath,
			isFilter: true,
		})),
		...readPaths.map((queryPath) => ({ checkedAs: 'read' as const, queryPath, isFilter: false })),
		...actionPaths.map((queryPath) => ({ checkedAs: 'action' as const, queryPath, isFilter: false })),
	];
}

/**
 * Fields of the requirement of the path, added if it isn't yet
 */
function requireFields(
	requirements: Requirements,
	path: QueryPath,
	collection: CollectionKey,
	checkedAs: PermissionAction,
	{ grantedBy = [collection], optional = false }: AccessRule = {},
): Set<FieldKey> {
	const key = JSON.stringify([path, collection, checkedAs, grantedBy, optional]);
	let requirement = requirements.get(key);

	if (!requirement) {
		requirement = { path: path.join('.'), collection, checkedAs, fields: new Set(), grantedBy, optional };
		requirements.set(key, requirement);
	}

	return requirement.fields;
}
