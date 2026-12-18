import { LOGICAL_FILTER_OPERATORS, RELATIONAL_FILTER_OPERATORS } from '@directus/constants';
import { isObjectLike } from 'lodash-es';
import { isIn } from './array-helpers.js';

/**
 * Calls `mapper` on every value of a filter that isn't expanded yet, keeping its structure. A plain value in place of an
 * operator object (Implicit Eq) is passed with the operator `_eq`.
 */
export function mapFilterValues(filter: unknown, mapper: (value: unknown, operator: string) => unknown): any {
	if (filter === null || filter === undefined) return filter;
	if (!isObjectLike(filter)) return mapper(filter, '_eq');

	return Object.fromEntries(
		Object.entries(filter as object).map(([key, value]) => [key, mapEntry(key, value, mapper)]),
	);
}

function mapEntry(key: string, value: any, mapper: (value: unknown, operator: string) => unknown): unknown {
	// A malformed logical operator is left for validation to reject
	if (isIn(key, LOGICAL_FILTER_OPERATORS)) {
		return Array.isArray(value) ? value.map((subFilter) => mapFilterValues(subFilter, mapper)) : value;
	}

	if (key.startsWith('_') && !isIn(key, RELATIONAL_FILTER_OPERATORS)) return mapper(value, key);

	return mapFilterValues(value, mapper);
}

export const LIST_OPERATORS = ['_in', '_nin', '_between', '_nbetween'];
export const GEOMETRY_OPERATORS = ['_intersects', '_nintersects', '_intersects_bbox', '_nintersects_bbox'];
