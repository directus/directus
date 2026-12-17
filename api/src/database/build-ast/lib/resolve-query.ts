import { useEnv } from '@directus/env';
import type { Query } from '@directus/types';
import type { BuildContext } from '../build-ast.js';
import { resolveAggregates, type ResolvedAggregate } from './resolve-aggregates.js';
import { type ResolvedFilter, resolveFilter } from './resolve-filter.js';
import { type ResolvedPath, resolvePath } from './resolve-path.js';
import { type ResolvedSearch, resolveSearch } from './resolve-search.js';
import { type ResolvedSort, resolveSort } from './resolve-sort.js';

export interface ResolvedQuery {
	filter: ResolvedFilter | null;
	sort: ResolvedSort[] | null;
	search: ResolvedSearch | null;
	group: ResolvedPath[] | null;
	aggregates: ResolvedAggregate[] | null;
	limit: number;
	offset: number | null;
	page: number | null;
}

/**
 * Resolves and checks a node's query parts. `nodePath` is the node's full path (`''` at the root).
 * `sortAliases` are the generated names of the node's selected `json(...)` columns, which a sort can refer to.
 */
export function resolveQuery(
	ctx: BuildContext,
	collection: string,
	query: Query,
	nodePath: string,
	sortAliases: Record<string, string> = {},
): ResolvedQuery {
	return {
		filter: query.filter ? resolveFilter(ctx, collection, query.filter, 'user', nodePath) : null,
		sort: query.sort ? resolveSort(ctx, collection, query.sort, query, nodePath, sortAliases) : null,
		search: query.search ? resolveSearch(ctx, collection, query.search) : null,
		group: query.group
			? query.group.map((field) => resolvePath(ctx, collection, field.split('.'), 'user', nodePath, 'column'))
			: null,
		aggregates: query.aggregate ? resolveAggregates(ctx, collection, query.aggregate, nodePath) : null,
		limit: typeof query.limit === 'number' ? query.limit : useEnv().QUERY_LIMIT_DEFAULT,
		offset: query.offset ?? null,
		page: query.page ?? null,
	};
}
