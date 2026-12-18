import { LOGICAL_FILTER_OPERATORS, RELATIONAL_FILTER_OPERATORS } from '@directus/constants';
import type { Filter } from '@directus/types';
import { isObjectLike } from 'lodash-es';
import { isIn } from './array-helpers.js';

/**
 * Applies Implicit Eq (a plain value means `_eq`) and Implicit And (several keys in one object mean `_and`), so every
 * object of the result has a single key.
 */
export function expandImplicitOperators(filter: Filter | null): Filter | null {
	if (filter === null || filter === undefined) return null;
	if (!isObjectLike(filter)) return { _eq: filter } as Filter;

	const filters = Object.entries(filter).map(([key, value]) => expandEntry(key, value));

	if (filters.length === 0) return {};
	if (filters.length === 1) return filters[0] ?? null;

	return { _and: filters };
}

function expandEntry(key: string, value: any): Filter {
	if (isIn(key, LOGICAL_FILTER_OPERATORS)) return { [key]: value.map(expandImplicitOperators) };
	if (key.startsWith('_') && !isIn(key, RELATIONAL_FILTER_OPERATORS)) return { [key]: value } as Filter;

	return { [key]: expandImplicitOperators(value) } as Filter;
}
