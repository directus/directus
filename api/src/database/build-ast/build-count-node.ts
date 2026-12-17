import type { Filter } from '@directus/types';
import type { BuildContext } from './build-ast.js';
import type { ASTNode } from './lib/build-node.js';
import { assertCasesResolve, resolveCases } from './lib/resolve-cases.js';
import { resolveFilter } from './lib/resolve-filter.js';
import { resolveSearch } from './lib/resolve-search.js';
import { assertQueryable } from './utils/assert-queryable.js';

/**
 * Builds the root node for `MetaService.filterCount`. The node keeps every case of the collection instead of pruning
 * them by field. The collection is checked like in `buildAst`.
 */
export function buildCountNode(
	input: { collection: string; filter: Filter | null; search: string | null },
	ctx: BuildContext,
): ASTNode {
	const { collection, filter, search } = input;

	assertQueryable({ collection, nodePath: '' }, ctx);

	const cases = ctx.rules ? resolveCases(ctx, collection, []).cases : [];

	assertCasesResolve(collection, cases);

	return {
		collection,
		keyColumns: [ctx.schema.collections[collection]!.primary],
		columns: [],
		relations: [],
		query: {
			filter: filter ? resolveFilter(ctx, collection, filter, 'user', '') : null,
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
