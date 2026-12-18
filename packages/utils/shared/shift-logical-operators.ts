import { LOGICAL_FILTER_OPERATORS, RELATIONAL_FILTER_OPERATORS } from '@directus/constants';
import type { Filter } from '@directus/types';
import { isIn } from './array-helpers.js';
import { isObject } from './is-object.js';

/**
 * Moves `_and` and `_or` above the fields they are nested in, so `{ a: { _or: [x, y] } }` becomes
 * `{ _or: [{ a: x }, { a: y }] }`. Expects an expanded filter, with a single key per object.
 */
export function shiftLogicalOperatorsUp(filter: Filter): Filter {
	return shift(filter);
}

function shift(filter: any): any {
	const key = Object.keys(filter)[0];
	if (!key) return filter;

	if (isIn(key, LOGICAL_FILTER_OPERATORS)) {
		return {
			[key]: filter[key].map(shift),
		};
	}

	// Shift logical operators within the relational sub-filter, but keep them nested under _some/_none.
	// Moving them outside changes the semantics: _none: { _or: [a, b] } vs _or: [{ _none: a }, { _none: b }].
	if (isIn(key, RELATIONAL_FILTER_OPERATORS) && isObject(filter[key])) {
		return { [key]: shift(filter[key]) };
	}

	if (key.startsWith('_')) return filter;

	return wrapField(key, shift(filter[key]));
}

/**
 * Wrap an already shifted filter in a field, pushing the field below any logical operators at its
 * top. Only those operators are walked: shifting the wrapped result again would re-walk the whole
 * subtree once per level of nesting.
 */
function wrapField(key: string, shifted: any): any {
	const childKey = Object.keys(shifted)[0];

	if (childKey && isIn(childKey, LOGICAL_FILTER_OPERATORS)) {
		return {
			[childKey]: shifted[childKey].map((nestedFilter: any) => wrapField(key, nestedFilter)),
		};
	}

	return { [key]: shifted };
}
