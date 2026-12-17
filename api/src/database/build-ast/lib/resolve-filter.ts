import { InvalidQueryError } from '@directus/errors';
import type { FieldFunction, Filter } from '@directus/types';
import { getOutputTypeForFunction, isObject } from '@directus/utils';
import type { BuildContext, SystemQuery } from '../build-ast.js';
import { assertCasesResolve, resolveCases, type ResolvedCase } from './resolve-cases.js';
import { checkHopTarget, type PathMode, type ResolvedHop, type ResolvedPath, resolvePath } from './resolve-path.js';
import { validateOperator } from './validate-operator.js';

/** A filter object as its entries in key order; `{}` becomes `[]` */
export type ResolvedFilter = ResolvedFilterEntry[];

export type ResolvedFilterEntry =
	/** One child per sub-object */
	| { kind: 'and' | 'or'; children: ResolvedFilter[] }
	| { kind: 'condition'; path: ResolvedPath; operator: string; value: unknown }
	| { kind: 'some' | 'none'; hop: ResolvedHop; filter: ResolvedFilter; cases: ResolvedCase[] };

/**
 * Resolves and checks a filter, keeping its object structure since the SQL text depends on it. Every key is checked,
 * including the extra keys of a multi-key entry (which are dropped) and, in `user` mode, `_or` branches next to `{}`.
 */
export function resolveFilter(
	ctx: BuildContext,
	collection: string,
	filter: Filter,
	mode: PathMode,
	nodePath: string,
): ResolvedFilter {
	const entries: ResolvedFilter = [];

	for (const [key, value] of Object.entries(filter)) {
		if (key === '_and' || key === '_or') {
			const subFilters = value as Filter[];

			// In a system filter, an `_or` holding `{}` is dropped unchecked
			if (mode !== 'user' && key === '_or' && subFilters.some((subFilter) => Object.keys(subFilter).length === 0)) {
				entries.push({ kind: 'or', children: [[]] });
				continue;
			}

			entries.push({
				kind: key === '_and' ? 'and' : 'or',
				children: subFilters.map((subFilter) => resolveFilter(ctx, collection, subFilter, mode, nodePath)),
			});

			continue;
		}

		// TODO (#16189) below the top level, a key starting with `_` is never read as a field name
		const entry = resolveFieldEntry(ctx, collection, [key], value, mode, nodePath, true);

		// An entry with no operator adds no condition but still counts as a key, so an `_or` holding it isn't `{}`
		entries.push(entry ?? { kind: 'and', children: [] });
	}

	return entries;
}

/** Appends the system query's filter, resolved without permission checks, to a resolved filter */
export function withSystemFilter(
	ctx: BuildContext,
	collection: string,
	filter: ResolvedFilter | null,
	systemQuery: SystemQuery | null | undefined,
): ResolvedFilter | null {
	if (!systemQuery?.filter) return filter;

	return [...(filter ?? []), ...resolveFilter(ctx, collection, systemQuery.filter, 'system', '')];
}

/**
 * Resolves one field entry through its nested keys. Only the first key at each level is kept; the rest are resolved and
 * checked, then dropped.
 */
function resolveFieldEntry(
	ctx: BuildContext,
	collection: string,
	path: string[],
	value: unknown,
	mode: PathMode,
	nodePath: string,
	keep: boolean,
): ResolvedFilterEntry | null {
	// A top-level key starting with `_` is used as both the field and its operator
	if (path.length === 1 && path[0]!.startsWith('_')) {
		return resolveCondition(ctx, collection, path, path[0]!, value, mode, nodePath);
	}

	if (!isObject(value)) return resolveCondition(ctx, collection, path, '_eq', value, mode, nodePath);

	let kept: ResolvedFilterEntry | null = null;

	Object.entries(value).forEach(([childKey, childValue], index) => {
		// TODO keys after the first are dropped; they should be ANDed into one `and` entry
		const keepChild = keep && index === 0;
		let entry: ResolvedFilterEntry | null;

		if (childKey === '_some' || childKey === '_none') {
			entry = resolveRelationalEntry(ctx, collection, path, childKey, childValue, mode, nodePath);
		} else if (childKey === '_and' || childKey === '_or') {
			// Logical operators below a field are skipped
			entry = null;
		} else if (childKey.startsWith('_')) {
			entry = resolveCondition(ctx, collection, path, childKey, childValue, mode, nodePath);
		} else {
			entry = resolveFieldEntry(ctx, collection, [...path, childKey], childValue, mode, nodePath, keepChild);
		}

		if (keepChild) kept = entry;
	});

	return kept;
}

function resolveRelationalEntry(
	ctx: BuildContext,
	collection: string,
	path: string[],
	operator: '_some' | '_none',
	subFilter: unknown,
	mode: PathMode,
	nodePath: string,
): ResolvedFilterEntry {
	const placementError = new InvalidQueryError({
		reason: `"${operator}" can only be used with top level relational alias field`,
	});

	if (path.length > 1) throw placementError;

	const { hops } = resolvePath(ctx, collection, path, mode, nodePath);
	const hop = hops[0];

	if (!hop || (hop.type !== 'o2m' && hop.type !== 'o2a')) throw placementError;

	const hopNodePath = [nodePath, path[0]].filter(Boolean).join('.');

	checkHopTarget(ctx, hop.to, mode, hopNodePath);

	const filter = resolveFilter(ctx, hop.to, (subFilter ?? {}) as Filter, mode, hopNodePath);
	const cases = ctx.rules ? resolveCases(ctx, hop.to, []).cases : [];

	// An empty sub-filter is a no-op, so its cases never reach the SQL
	if (!isObject(subFilter) || Object.keys(subFilter).length > 0) assertCasesResolve(hop.to, cases);

	return { kind: operator === '_some' ? 'some' : 'none', hop, filter, cases };
}

function resolveCondition(
	ctx: BuildContext,
	collection: string,
	path: string[],
	operator: string,
	value: unknown,
	mode: PathMode,
	nodePath: string,
): ResolvedFilterEntry {
	const resolvedPath = resolvePath(ctx, collection, path, mode, nodePath);
	const { fn, field: info } = resolvedPath;

	let type = info.type;

	if (fn?.kind === 'column') type = getOutputTypeForFunction(fn.name as FieldFunction);
	if (fn?.kind === 'relationalCount') type = 'integer';

	validateOperator(type, operator, fn ? undefined : info.special);

	return { kind: 'condition', path: resolvedPath, operator, value: castValue(type, operator, value) };
}

/**
 * Casts numeric values for functions with a numeric output and for integer, float and decimal fields. Operators that
 * take no value are skipped, and dates are left as written.
 */
function castValue(type: string, operator: string, value: unknown): unknown {
	if (value === undefined || operator === '_json') return value;
	if (['_null', '_nnull', '_empty', '_nempty'].includes(operator)) return value;
	if (value === null && ['_eq', '_ieq', '_neq', '_nieq'].includes(operator)) return value;

	const compareValue = Array.isArray(value) ? value.filter((entry) => entry !== undefined) : value;

	if (!['integer', 'float', 'decimal'].includes(type)) return compareValue;

	const toNumber = (entry: unknown) => {
		const number = Number(entry);
		if (Number.isNaN(number)) throw new InvalidQueryError({ reason: 'Invalid numeric value' });
		return number;
	};

	return Array.isArray(compareValue) ? compareValue.map(toNumber) : toNumber(compareValue);
}
