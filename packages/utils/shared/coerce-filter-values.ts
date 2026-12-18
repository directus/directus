import type { Filter } from '@directus/types';
import { deepMap } from './deep-map.js';

/** Turns the strings a query string can't type (`'true'`, `'false'`, `'null'`) into their values */
export function coerceFilterValues(filter: Filter): Filter {
	return deepMap(filter, (value) => {
		if (value === 'true') return true;
		if (value === 'false') return false;
		if (value === 'null' || value === 'NULL') return null;

		return value;
	});
}
