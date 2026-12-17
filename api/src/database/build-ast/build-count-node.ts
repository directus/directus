import type { Filter } from '@directus/types';
import type { BuildContext, SystemQuery } from './build-ast.js';
import type { ASTNode } from './lib/build-node.js';
import { assertCasesResolve, resolveCases } from './lib/resolve-cases.js';
import { resolveFilter, withSystemFilter } from './lib/resolve-filter.js';
import { resolveSearch } from './lib/resolve-search.js';
import { assertQueryable } from './utils/assert-queryable.js';

/**
 * Builds the root node for `MetaService.filterCount`. The node keeps every case of the collection instead of pruning
 * them by field. The collection is checked like in `buildAst`, and the system query's filter is ANDed with `filter`.
 */
export function buildCountNode(
	input: { collection: string; filter: Filter | null; systemQuery?: SystemQuery | null; search: string | null },
	ctx: BuildContext,
): ASTNode {
	const { collection, filter, systemQuery, search } = input;

	assertQueryable({ collection, nodePath: '' }, ctx);

	const cases = ctx.rules ? resolveCases(ctx, collection, []).cases : [];

	assertCasesResolve(collection, cases);

	return {
		collection,
		keyColumns: [ctx.schema.collections[collection]!.primary],
		columns: [],
		relations: [],
		query: {
			filter: withSystemFilter(
				ctx,
				collection,
				filter ? resolveFilter(ctx, collection, filter, 'user', '') : null,
				systemQuery,
			),
			sort: null,
			search: search ? resolveSearch(ctx, collection, search) : null,
			group: null,
			aggregates: null,
			limit: -1,
			offset: null,
			page: null,
		},
		cases,
		outputPaths: [],
		aliasMap: {},
	};
}
