import type { Query, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { getHelpers } from '../database/helpers/index.js';
import type { ChildNode } from '../types/ast.js';
import { toVersionSystemColumn } from './fields.js';
import { rewriteFilter } from './filter.js';
import { getUnionSchema } from './schema.js';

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

/**
 * Requested version fields of a level, `directus_version` or `directus_version.<key>`
 */
export function getVersionFields(children: ChildNode[]): string[] {
	return children.flatMap((child) => (child.type === 'version' ? [child.fieldKey] : []));
}
