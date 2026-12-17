import type { LOGICAL_FILTER_OPERATORS, RELATIONAL_FILTER_OPERATORS } from '@directus/constants';
import { InvalidQueryError } from '@directus/errors';
import type { FieldFilterOperator, FieldFunction, Filter } from '@directus/types';
import { getOutputTypeForFunction, isObject } from '@directus/utils';
import type { BuildContext, SystemQuery } from '../build-ast.js';
import { validateOperator } from '../utils/validate-operator.js';
import { assertCasesResolve, resolveCases, type ResolvedCase } from './resolve-cases.js';
import { checkHopTarget, type PathMode, type ResolvedHop, type ResolvedPath, resolvePath } from './resolve-path.js';

export type ResolvedFilter = ResolvedFilterEntry[];

/**
 * One key of a filter object: a logical group, a condition on a field, or a check on related rows. Checked against the
 * schema and, for a user filter, the read rules.
 */
export type ResolvedFilterEntry =
	| {
			/** An `_and` or `_or` of sub-filters (e.g. `{ _or: [...] }`) */
			kind: 'logical';
			/** Whether a row must match every filter (`_and`) or any one (`_or`) */
			operator: (typeof LOGICAL_FILTER_OPERATORS)[number];
			/** One per sub-object, in order */
			filters: ResolvedFilter[];
	  }
	| {
			/** A condition on a field (e.g. `{ title: { _eq: 'a' } }`) */
			kind: 'conditional';
			/**
			 * The path to the field used for filtering (e.g. `title`, `author.name`,
			 * or `year(date)`). Related tables are automatically joined when needed,
			 * allowing the field or its function result to be compared against `value`.
			 */
			path: ResolvedPath;
			/** The comparison (e.g. `_eq`, `_in`, `_null`) */
			operator: keyof FieldFilterOperator;
			/** The value to compare with, cast when relevant (e.g. for numeric `'5'` to `5`) */
			value: unknown;
	  }
	| {
			/** A check on an o2m or o2a field's related rows (e.g. `{ comments: { _some: { text: { _eq: 'a' } } } }`) */
			kind: 'relational';
			/** Whether a row needs some related row to match (`_some`) or none (`_none`) */
			operator: (typeof RELATIONAL_FILTER_OPERATORS)[number];
			/** The hop (e.g. join) to the related rows */
			hop: ResolvedHop;
			/** The filter on the related rows */
			filter: ResolvedFilter;
			/** The related collection's read rules, which limit the rows that can match; `[]` for full access */
			cases: ResolvedCase[];
	  };

/**
 * Resolves and checks a filter, keeping its shape since the SQL mirrors it. Every key is checked, even the ones dropped
 * later: extra keys of a multi-key entry and, in `user` mode, `_or` branches beside `{}`.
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
				entries.push({ kind: 'logical', operator: '_or', filters: [[]] });
				continue;
			}

			entries.push({
				kind: 'logical',
				operator: key,
				filters: subFilters.map((subFilter) => resolveFilter(ctx, collection, subFilter, mode, nodePath)),
			});

			continue;
		}

		// TODO (#16189) below the top level, a key starting with `_` is never read as a field name
		const entry = resolveFieldEntry(ctx, collection, [key], value, mode, nodePath, true);

		// A key with no condition still counts, so an `_or` holding it isn't read as `{}`
		entries.push(entry ?? { kind: 'logical', operator: '_and', filters: [] });
	}

	return entries;
}

/** Appends the system query's filter, resolved without permission checks */
export function withSystemFilter(
	ctx: BuildContext,
	collection: string,
	filter: ResolvedFilter | null,
	systemQuery: SystemQuery | null | undefined,
): ResolvedFilter | null {
	if (!systemQuery?.filter) return filter;

	return [...(filter ?? []), ...resolveFilter(ctx, collection, systemQuery.filter, 'system', '')];
}

/** Resolves a field key through its nested keys, keeping only the first key at each level but checking them all */
function resolveFieldEntry(
	ctx: BuildContext,
	collection: string,
	path: string[],
	value: unknown,
	mode: PathMode,
	nodePath: string,
	keep: boolean,
): ResolvedFilterEntry | null {
	// A top-level key starting with `_` is both the field and the operator
	if (path.length === 1 && path[0]!.startsWith('_')) {
		return resolveCondition(ctx, collection, path, path[0]!, value, mode, nodePath);
	}

	if (!isObject(value)) return resolveCondition(ctx, collection, path, '_eq', value, mode, nodePath);

	let kept: ResolvedFilterEntry | null = null;

	Object.entries(value).forEach(([childKey, childValue], index) => {
		// TODO keys after the first are dropped; they should be ANDed into one `_and` entry
		const keepChild = keep && index === 0;
		let entry: ResolvedFilterEntry | null;

		if (childKey === '_some' || childKey === '_none') {
			entry = resolveRelationalEntry(ctx, collection, path, childKey, childValue, mode, nodePath);
		} else if (childKey === '_and' || childKey === '_or') {
			// Logical operators below a field are ignored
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
	operator: (typeof RELATIONAL_FILTER_OPERATORS)[number],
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

	// An empty sub-filter adds no SQL, so its cases don't need to resolve
	if (!isObject(subFilter) || Object.keys(subFilter).length > 0) assertCasesResolve(hop.to, cases);

	return { kind: 'relational', operator, hop, filter, cases };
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

	return {
		kind: 'conditional',
		path: resolvedPath,
		// `validateOperator` has checked it
		operator: operator as keyof FieldFilterOperator,
		value: castValue(type, operator, value),
	};
}

/** Casts the value to numbers when the field or function is numeric. Operators without a value are skipped */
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
