import { LOGICAL_FILTER_OPERATORS } from '@directus/constants';
import type { Accountability, Filter, Policy, Role, User } from '@directus/types';
import { isIn } from './array-helpers.js';
import { get } from './get-with-arrays.js';
import { isObject } from './is-object.js';
import { LIST_OPERATORS, mapFilterValues } from './map-filter-values.js';
import { parseNow } from './parse-now.js';

export type ParseFilterContext = {
	// The user can add any custom fields to any of them
	$CURRENT_USER?: User & Record<string, any>;
	$CURRENT_ROLE?: Role & Record<string, any>;
	$CURRENT_ROLES?: (Role & Record<string, any>)[];
	$CURRENT_POLICIES?: (Policy & Record<string, any>)[];
};

export type BasicAccountability = Pick<Accountability, 'user' | 'role' | 'roles'>;

/**
 * Replaces `$NOW` and `$CURRENT_*` in the values of a decoded filter. A variable in a list that holds a list (e.g.
 * `$CURRENT_ROLES`) is spread into it.
 */
export function resolveDynamicVariables(
	filter: Filter | null,
	accountability: BasicAccountability | null,
	context: ParseFilterContext = {},
): Filter | null {
	const resolve = (value: unknown) => parseDynamicVariable(value, accountability, context);

	return mapFilterValues(filter, (value, operator) => {
		if (LIST_OPERATORS.includes(operator)) return Array.isArray(value) ? value.flatMap(resolve) : resolve(value);
		if (operator === '_json') return isObject(value) ? resolveJsonFilter(value, resolve) : value;

		return resolve(value);
	});
}

function resolveJsonFilter(
	jsonFilter: Record<string, unknown>,
	resolve: (value: unknown) => unknown,
): Record<string, unknown> {
	const result: Record<string, unknown> = {};

	for (const [key, value] of Object.entries(jsonFilter)) {
		if (isIn(key, LOGICAL_FILTER_OPERATORS)) {
			result[key] = Array.isArray(value)
				? value.map((sub) => (isObject(sub) ? resolveJsonFilter(sub, resolve) : sub))
				: value;
		} else if (LIST_OPERATORS.includes(key)) {
			result[key] = Array.isArray(value) ? value.flatMap(resolve) : resolve(value);
		} else if (key.startsWith('_')) {
			result[key] = resolve(value);
		} else {
			result[key] = isObject(value) ? resolveJsonFilter(value, resolve) : value;
		}
	}

	return result;
}

export function parseDynamicVariable(
	value: any,
	accountability: BasicAccountability | null,
	context: ParseFilterContext,
): any {
	if (typeof value !== 'string') {
		return value;
	}

	if (value.startsWith('$NOW')) {
		return parseNow(value);
	}

	if (value.startsWith('$CURRENT_USER')) {
		if (value === '$CURRENT_USER') return accountability?.user ?? null;
		return get(context, value, null);
	}

	if (value.startsWith('$CURRENT_ROLES')) {
		if (value === '$CURRENT_ROLES') return accountability?.roles ?? null;
		return get(context, value, null);
	}

	if (value.startsWith('$CURRENT_ROLE')) {
		if (value === '$CURRENT_ROLE') return accountability?.role ?? null;
		return get(context, value, null);
	}

	if (value.startsWith('$CURRENT_POLICIES')) {
		if (value === '$CURRENT_POLICIES')
			return (get(context, value, null) as Policy[] | null)?.map(({ id }) => id) ?? null;
		return get(context, value, null);
	}

	return value;
}
