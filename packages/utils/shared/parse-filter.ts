import type { Filter } from '@directus/types';
import { coerceFilterValues } from './coerce-filter-values.js';
import { decodeFilter } from './decode-filter.js';
import { deepMap } from './deep-map.js';
import { expandImplicitOperators } from './expand-implicit-operators.js';
import {
	type BasicAccountability,
	parseDynamicVariable,
	type ParseFilterContext,
	resolveDynamicVariables,
} from './resolve-dynamic-variables.js';
import { shiftLogicalOperatorsUp } from './shift-logical-operators.js';

/**
 * Runs every stage on a filter: decoding, dynamic variables, Implicit Eq and Implicit And, coercion of `'true'`,
 * `'false'` and `'null'` (unless skipped), and moving logical operators up.
 */
export function parseFilter(
	filter: Filter | null,
	accountability: BasicAccountability | null,
	context: ParseFilterContext = {},
	skipCoercion = false,
): Filter | null {
	const resolved = resolveDynamicVariables(decodeFilter(filter), accountability, context);
	let parsedFilter = expandImplicitOperators(resolved);

	if (!parsedFilter) return parsedFilter;

	// Runs after the variables, so their values are coerced too
	if (skipCoercion === false) parsedFilter = coerceFilterValues(parsedFilter);

	return shiftLogicalOperatorsUp(parsedFilter);
}

export function parsePreset(
	preset: Record<string, any> | null,
	accountability: BasicAccountability | null,
	context: ParseFilterContext,
): any {
	if (!preset) return preset;
	return deepMap(preset, (value) => {
		if (value === 'true') return true;
		if (value === 'false') return false;
		if (value === 'null' || value === 'NULL') return null;

		return parseDynamicVariable(value, accountability, context);
	});
}
