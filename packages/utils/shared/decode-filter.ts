import { LOGICAL_FILTER_OPERATORS } from '@directus/constants';
import type { Filter } from '@directus/types';
import { isIn } from './array-helpers.js';
import { isObject } from './is-object.js';
import { GEOMETRY_OPERATORS, LIST_OPERATORS, mapFilterValues } from './map-filter-values.js';
import { parseJSON } from './parse-json.js';
import { toArray } from './to-array.js';

/**
 * Repairs the values of a filter that came through a query string or JSON, without changing its meaning: lists that
 * `qs` turned into objects, comma separated lists, and GeoJSON passed as a string.
 */
export function decodeFilter(filter: Filter | null): Filter | null {
	return mapFilterValues(filter, (value, operator) => {
		// `qs` parses array indices above 20 as object keys
		if (LIST_OPERATORS.includes(operator)) return toArray(isObject(value) ? Object.values(value) : value);
		if (GEOMETRY_OPERATORS.includes(operator)) return typeof value === 'string' ? parseGeometry(value) : value;
		if (operator === '_json') return isObject(value) ? decodeJsonFilter(value) : value;

		return value;
	});
}

/** A string that isn't JSON is kept, for validation to reject */
function parseGeometry(value: string): unknown {
	try {
		return parseJSON(value);
	} catch {
		return value;
	}
}

function decodeJsonFilter(jsonFilter: Record<string, unknown>): Record<string, unknown> {
	const result: Record<string, unknown> = {};

	for (const [key, value] of Object.entries(jsonFilter)) {
		if (isIn(key, LOGICAL_FILTER_OPERATORS)) {
			result[key] = Array.isArray(value) ? value.map((sub) => (isObject(sub) ? decodeJsonFilter(sub) : sub)) : value;
		} else if (LIST_OPERATORS.includes(key)) {
			// Anything else that isn't a list is left for validation to reject
			result[key] = isObject(value) ? Object.values(value) : value;
		} else if (key.startsWith('_')) {
			result[key] = value;
		} else {
			result[key] = isObject(value) ? decodeJsonFilter(value) : value;
		}
	}

	return result;
}
