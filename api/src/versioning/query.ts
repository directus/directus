import type { Query, SchemaOverview } from '@directus/types';
import { getRelationInfo } from '@directus/utils';
import type { Knex } from 'knex';
import { getHelpers } from '../database/helpers/index.js';
import { extractPathsFromQuery } from '../permissions/modules/process-ast/utils/extract-paths-from-query.js';
import { VERSION_SYSTEM_FIELDS } from '../services/version-tables/constants.js';
import type { ChildNode } from '../types/ast.js';
import { parseFilterKey } from '../utils/parse-filter-key.js';
import { toVersionSystemColumn } from './fields.js';
import { rewriteFilter } from './filter.js';
import { getA2ORelatedCollection, getUnionSchema } from './schema.js';

type Context = { knex: Knex; schema: SchemaOverview };

/**
 * Whether the query asks for versions, using `version=true`
 */
export function isVersionedQuery(query: Query) {
	return query.version === true;
}

/**
 * Rewrite the query of a versioned level for the combined rows of live items and versions: version system fields
 * (`directus_version.<key>`) map to their columns, and filters on m2o and a2o relations match referenced versions as
 * well.
 */
export function rewriteVersionedQuery(collection: string, query: Query, context: Context): Query {
	const rewritten: Query = { ...query };

	if (query.filter) {
		rewritten.filter = rewriteFilter(
			query.filter,
			{
				collection: context.schema.versioning![collection]!.union.collection,
				hasSystemFields: true,
				references: true,
			},
			{ schema: getUnionSchema(context.schema), versioning: getHelpers(context.knex).versioning },
		);
	}

	if (query.sort) {
		rewritten.sort = query.sort.map((sort) =>
			sort.startsWith('-') ? `-${toVersionSystemColumn(sort.slice(1))}` : toVersionSystemColumn(sort),
		);
	}

	if (query.group) rewritten.group = query.group.map(toVersionSystemColumn);

	if (query.aggregate) {
		rewritten.aggregate = Object.fromEntries(
			Object.entries(query.aggregate).map(([func, fields]) => [func, fields.map(toVersionSystemColumn)]),
		);
	}

	return rewritten;
}

/** Shadow tables by name, with the fields read from them */
export type Shadows = Map<string, Set<string>>;

const SYSTEM_COLUMNS: string[] = Object.values(VERSION_SYSTEM_FIELDS);

/**
 * The shadow tables the query of a versioned level reads, its own one included, with the fields it reads from them,
 * which require read access. Follows the paths of the rewritten query through the union schema, so the shadow tables
 * are the ones the SQL reads: the level's own one, the versions referenced by its filters and the published versions of
 * live items filtered on version system fields.
 */
export function getVersionedQueryShadows(collection: string, query: Query, context: Context): Shadows {
	const { relations } = getUnionSchema(context.schema);
	const { union, shadow: own } = context.schema.versioning![collection]!;

	const shadowTables = new Set(
		Object.values(context.schema.versioning!).flatMap(({ shadow }) => shadow?.collection ?? []),
	);

	const shadows: Shadows = new Map(own ? [[own.collection, new Set()]] : []);
	const shadowFields = (shadow: string) => shadows.get(shadow) ?? shadows.set(shadow, new Set()).get(shadow)!;
	const { readPaths, actionPaths } = extractPathsFromQuery(rewriteVersionedQuery(collection, query, context));

	for (const path of [...readPaths, ...actionPaths]) {
		let current = union.collection;
		// Shadow table the fields of the current rows are read from, the own one for the version rows of the level
		let shadow = own?.collection ?? null;

		for (const part of path) {
			const [field, a2oCollection] = part.split(':') as [string, string | undefined];
			const { relation, oppositeCollection } = getRelationInfo(relations, current, field);

			const related =
				a2oCollection && relation
					? getA2ORelatedCollection(context.schema, relation, a2oCollection)
					: (a2oCollection ?? oppositeCollection);

			const isReference = !!related && shadowTables.has(related);

			// References to versions and system columns aren't fields that permissions grant
			if (isReference) shadowFields(related);
			else if (shadow && !SYSTEM_COLUMNS.includes(field)) shadowFields(shadow).add(parseFilterKey(field).fieldName);

			if (!related) break;

			current = related;
			shadow = isReference ? related : null;
		}
	}

	return shadows;
}

/**
 * Requested version fields of a level, `directus_version` or `directus_version.<key>`
 */
export function getVersionFields(children: ChildNode[]): string[] {
	return children.flatMap((child) => (child.type === 'version' ? [child.fieldKey] : []));
}
