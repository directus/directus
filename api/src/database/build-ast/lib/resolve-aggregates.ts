import type { Aggregate } from '@directus/types';
import type { BuildContext } from '../build-ast.js';
import { type ResolvedPath, resolvePath } from './resolve-path.js';

export interface ResolvedAggregate {
	/** The aggregate function (e.g. `count`, `sum`, `countDistinct`) */
	fn: string;
	/** The field path to aggregate (e.g. `rating` in `{ sum: ['rating'] }`), or `null` for `*` and `countAll` */
	path: ResolvedPath | null;
}

/** One entry per aggregated field, in the query's order */
export function resolveAggregates(
	ctx: BuildContext,
	collection: string,
	aggregate: Aggregate,
	nodePath: string,
): ResolvedAggregate[] {
	return Object.entries(aggregate).flatMap(([fn, fields]) => {
		if (!fields) return [];
		// Takes no field; GraphQL sends it with an empty list
		if (fn === 'countAll') return [{ fn, path: null }];

		return fields.map((field) => ({
			fn,
			path: field === '*' ? null : resolvePath(ctx, collection, field.split('.'), 'user', nodePath, 'column'),
		}));
	});
}
