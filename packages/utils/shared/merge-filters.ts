import type { Filter, LogicalFilterAND, LogicalFilterOR } from '@directus/types';

export function mergeFilters(
	filterA: Filter | null,
	filterB: Filter | null,
	strategy: 'and' | 'or' = 'and',
): Filter | null {
	if (!filterA) return filterB;
	if (!filterB) return filterA;

	// `{}` matches every item, and an `_and`/`_or` holding it is refused by the API
	const isEmptyA = Object.keys(filterA).length === 0;
	const isEmptyB = Object.keys(filterB).length === 0;

	if (isEmptyA || isEmptyB) {
		if (strategy === 'or') return {};
		return isEmptyA ? filterB : filterA;
	}

	return {
		[`_${strategy}`]: [filterA, filterB],
	} as LogicalFilterAND | LogicalFilterOR;
}
