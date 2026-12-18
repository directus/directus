import type { Aggregate } from '@directus/types';
import { splitFieldPath } from '../../../utils/split-field-path.js';
import type { BuildContext } from '../build-ast.js';
import { assertAllowedOnAllItems } from './resolve-cases.js';
import { type ResolvedPath, resolvePath } from './resolve-path.js';

export interface ResolvedAggregate {
	/** The aggregate function (e.g. `count`, `sum`, `countDistinct`) */
	fn: string;
	/**
	 * The field to aggregate with its function, if any (e.g. `rating` or `year(published_on)`), always one of the node's
	 * own, or `null` for `*` and `countAll`
	 */
	path: ResolvedPath | null;
}

/**
 * One entry per aggregated field, in the query's order. `assertAggregateQuery` refuses relational and nested fields and
 * the json function.
 */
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

		return fields.map((field) => {
			if (field === '*') return { fn, path: null };

			const path = resolvePath(ctx, collection, splitFieldPath(field), 'user', nodePath, 'column');
			assertAllowedOnAllItems(ctx, collection, path, nodePath);

			return { fn, path };
		});
	});
}
