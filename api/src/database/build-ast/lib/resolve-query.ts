import { useEnv } from '@directus/env';
import { InvalidQueryError } from '@directus/errors';
import type { Query } from '@directus/types';
import { splitFieldPath } from '../../../utils/split-field-path.js';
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
	/** The fields to group by, always the node's own */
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
			? query.group.map((field) => resolvePath(ctx, collection, splitFieldPath(field), 'user', nodePath, 'column'))
			: null,
		aggregates: query.aggregate ? resolveAggregates(ctx, collection, query.aggregate, nodePath) : null,
		limit: typeof query.limit === 'number' ? query.limit : useEnv().QUERY_LIMIT_DEFAULT,
		offset: query.offset ?? null,
		page: query.page ?? null,
	};
}

/**
 * An aggregate or group query reads the node's own fields only, an aggregate takes no json function, and its rows hold
 * only the group fields and the aggregates, so a sort must name one of those.
 */
export function assertAggregateQuery({ group, aggregates, sort }: ResolvedQuery): void {
	for (const path of group ?? []) {
		if (path.hops.length > 0) {
			throw new InvalidQueryError({ reason: `Can't group by relational field "${path.parts.join('.')}"` });
		}
	}

	for (const { path } of aggregates ?? []) {
		if (path && (path.hops.length > 0 || path.fn?.kind === 'relationalCount')) {
			throw new InvalidQueryError({ reason: `Can't aggregate relational field "${path.parts.join('.')}"` });
		}

		if (path?.fn?.kind === 'json') {
			throw new InvalidQueryError({ reason: `Can't aggregate json function "${path.parts.join('.')}"` });
		}
	}

	if (!group) return;

	for (const { raw, path } of sort ?? []) {
		if (path && findGroupIndex(group, path) === -1) {
			throw new InvalidQueryError({
				reason: `Can't sort a grouped query by "${raw}", which isn't grouped or aggregated`,
			});
		}
	}
}

/** The index of the group field a path names, or `-1` */
export function findGroupIndex(group: ResolvedPath[], path: ResolvedPath): number {
	const key = path.parts.join('.');
	return group.findIndex(({ parts }) => parts.join('.') === key);
}
