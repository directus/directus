import type { Query, SchemaOverview } from '@directus/types';
import { uniq } from 'lodash-es';
import type { Rules } from '../../permissions/modules/fetch-rules/fetch-rules.js';
import { type ASTNode, buildNode } from './lib/build-node.js';
import { getDefaultSort } from './lib/node-query.js';
import { withSystemFilter } from './lib/resolve-filter.js';
import { assertQueryable } from './utils/assert-queryable.js';

export interface BuildContext {
	schema: SchemaOverview;
	/** `null` means full access */
	rules: Rules<'read'> | null;
}

/** Query parts written by server code. They skip permission checks, so their values must never come from the request. */
export type SystemQuery = Pick<Query, 'filter'>;

export interface BuildAstOptions {
	/** The collection the root node reads */
	collection: string;
	/** The request's query */
	query: Query;
	/** system-set query parts, applied without permission checks */
	systemQuery?: SystemQuery | null;
}

/**
 * Resolves and checks a read query against the schema and read rules, without touching the database. Throws if the
 * query asks for something that doesn't exist or isn't allowed. The system query's filter is ANDed with the query's
 * filter.
 */
export function buildAst({ collection, query, systemQuery }: BuildAstOptions, context: BuildContext): ASTNode {
	const ctx: BuildContext = { schema: context.schema, rules: context.rules };

	assertQueryable({ collection, nodePath: '' }, ctx);

	const isAggregate = Object.keys(query.aggregate || {}).length > 0;
	let fields = query.fields ?? ['*'];

	// Aggregates can't be mixed with regular fields, and a group replaces the requested fields
	if (isAggregate) fields = [];
	if (query.group) fields = query.group;

	const rootQuery: Query & { fields: string[] } = { ...query, fields: uniq(fields) };

	// An aggregate without a group returns a single row, so the sort is ignored
	if (isAggregate && !query.group?.[0]) {
		delete rootQuery.sort;
	} else {
		rootQuery.sort = query.sort ?? getDefaultSort(ctx, collection, { group: query.group });
	}

	const node = buildNode(ctx, { collection, query: rootQuery, nodePath: '' });

	node.query.filter = withSystemFilter(ctx, collection, node.query.filter, systemQuery);

	return node;
}
