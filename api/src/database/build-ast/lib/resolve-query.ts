import { useEnv } from '@directus/env';
import type { Query } from '@directus/types';
import { splitFieldPath } from '../../../utils/split-field-path.js';
import type { BuildContext } from '../build-ast.js';
import { type ResolvedFilter, resolveFilter } from './resolve-filter.js';
import { type ResolvedPath, resolvePath } from './resolve-path.js';
import { type ResolvedSearch, resolveSearch } from './resolve-search.js';

export interface ResolvedQuery {
	filter: ResolvedFilter | null;
	sort: ResolvedSort[] | null;
	search: ResolvedSearch | null;
	group: ResolvedPath[] | null;
	/** `path` is null for `*` */
	aggregates: { fn: string; path: ResolvedPath | null }[] | null;
	/** With `QUERY_LIMIT_DEFAULT` applied */
	limit: number;
	offset: number | null;
	page: number | null;
}

export interface ResolvedSort {
	/** As written, including any `-` and alias name */
	raw: string;
	/** `null` when the sort names an aggregate result, like `count` or `sum.rating` */
	path: ResolvedPath | null;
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
	const resolve = (field: string) => resolvePath(ctx, collection, field.split('.'), 'user', nodePath, 'column');

	return {
		filter: query.filter ? resolveFilter(ctx, collection, query.filter, 'user', nodePath) : null,
		sort: query.sort ? query.sort.map((raw) => resolveSort(ctx, collection, query, nodePath, sortAliases, raw)) : null,
		search: query.search ? resolveSearch(ctx, collection, query.search) : null,
		group: query.group ? query.group.map(resolve) : null,
		aggregates: query.aggregate
			? Object.entries(query.aggregate).flatMap(([fn, fields]) => {
					if (!fields) return [];
					// Takes no field; GraphQL sends it with an empty list
					if (fn === 'countAll') return [{ fn, path: null }];

					return fields.map((field) => ({ fn, path: field === '*' ? null : resolve(field) }));
				})
			: null,
		limit: typeof query.limit === 'number' ? query.limit : Number(useEnv()['QUERY_LIMIT_DEFAULT']),
		offset: query.offset ?? null,
		page: query.page ?? null,
	};
}

function resolveSort(
	ctx: BuildContext,
	collection: string,
	query: Query,
	nodePath: string,
	sortAliases: Record<string, string>,
	raw: string,
): ResolvedSort {
	const parts = splitFieldPath(raw.startsWith('-') ? raw.slice(1) : raw);

	if (query.aggregate && parts[0]! in query.aggregate) return { raw, path: null };

	if (parts.length === 1) {
		const field = query.alias?.[parts[0]!] ?? sortAliases[parts[0]!] ?? parts[0]!;
		return { raw, path: resolvePath(ctx, collection, [field], 'user', nodePath, 'column') };
	}

	return { raw, path: resolvePath(ctx, collection, parts, 'user', nodePath, 'column') };
}
