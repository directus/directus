import type { Query, SchemaOverview } from '@directus/types';
import type { Rules } from '../../permissions/modules/fetch-rules/fetch-rules.js';
import { type ASTNode, buildNode } from './lib/build-node.js';
import { rootQuery } from './lib/node-query.js';
import { withSystemFilter } from './lib/resolve-filter.js';
import { assertQueryable } from './utils/assert-queryable.js';

export interface BuildContext {
	schema: SchemaOverview;
	/** `null` means full access */
	rules: Rules<'read'> | null;
}

/** Query parts written by server code. They skip permission checks, so their values must never come from the request. */
export type SystemQuery = Pick<Query, 'filter'>;

/**
 * Resolves and checks a read query against the schema and read rules, without touching the database. Throws if the
 * query asks for something that doesn't exist or isn't allowed. The system query's filter is ANDed with the query's
 * filter.
 */
export function buildAst(
	input: { collection: string; query: Query; systemQuery?: SystemQuery | null },
	context: BuildContext,
): ASTNode {
	const ctx: BuildContext = { schema: context.schema, rules: context.rules };
	const { collection } = input;

	assertQueryable({ collection, nodePath: '' }, ctx);

	const node = buildNode(ctx, { collection, query: rootQuery(ctx, collection, input.query), nodePath: '' });

	node.query.filter = withSystemFilter(ctx, collection, node.query.filter, input.systemQuery);

	return node;
}
