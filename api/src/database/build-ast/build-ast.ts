import type { Query, SchemaOverview } from '@directus/types';
import { isEmpty, uniq } from 'lodash-es';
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

	const isAggregate = !isEmpty(query.aggregate);
	let fields = query.fields ?? ['*'];

	// Aggregates can't be mixed with regular fields
	if (isAggregate) fields = [];

	// A grouped query can only select the columns it groups by, so it replaces the requested fields
	if (query.group) fields = query.group;

	const rootQuery: Query & { fields: string[] } = { ...query, fields: uniq(fields) };

	// An aggregate without a group returns a single row, so the sort is ignored
	if (isAggregate && !query.group) {
		delete rootQuery.sort;
	} else {
		rootQuery.sort = getSort({ collection, sort: query.sort, group: query.group }, ctx);
	}

	return buildNode(ctx, { collection, query: rootQuery, nodePath: '' });
}
