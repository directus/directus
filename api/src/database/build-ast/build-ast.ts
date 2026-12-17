import type { Query, SchemaOverview } from '@directus/types';
import { uniq } from 'lodash-es';
import type { Rules } from '../../permissions/modules/fetch-rules/fetch-rules.js';
import { type ASTNode, buildNode } from './lib/build-node.js';
import { assertQueryable } from './utils/assert-queryable.js';
import { getSort } from './utils/get-sort.js';

export interface BuildContext {
	schema: SchemaOverview;
	/** `null` means full access */
	rules: Rules<'read'> | null;
}

export interface BuildAstOptions {
	/** The collection the root node reads */
	collection: string;
	/** The request's query */
	query: Query;
}

/**
 * Resolves and checks a read query against the schema and read rules, without touching the database. Throws if the
 * query asks for something that doesn't exist or isn't allowed.
 */
export function buildAst({ collection, query }: BuildAstOptions, context: BuildContext): ASTNode {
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
		rootQuery.sort = getSort({ collection, sort: query.sort, group: query.group }, ctx);
	}

	return buildNode(ctx, { collection, query: rootQuery, nodePath: '' });
}
