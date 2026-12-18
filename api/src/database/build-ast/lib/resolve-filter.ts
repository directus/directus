import type { LOGICAL_FILTER_OPERATORS, RELATIONAL_FILTER_OPERATORS } from '@directus/constants';
import { InvalidQueryError } from '@directus/errors';
import type { FieldFunction, Filter } from '@directus/types';
import { getOutputTypeForFunction, isImplicitRelation, isObject } from '@directus/utils';
import { uniq } from 'lodash-es';
import type { BuildContext } from '../build-ast.js';
import { validateOperator } from '../utils/validate-operator.js';
import { type ConditionOperator, mapOperator, type MappedOperator } from './map-operator.js';
import {
	assertCaseResolves,
	assertCasesResolve,
	getGuardedBy,
	resolveCases,
	type ResolvedCase,
} from './resolve-cases.js';
import {
	getHopCases,
	getPathFields,
	type PathMode,
	type ResolvedHop,
	type ResolvedPath,
	resolvePath,
} from './resolve-path.js';

export type ResolvedFilter = ResolvedFilterEntry[];

/**
 * One key of a filter object: a logical group, a negation, a condition on a field, or a check on related rows. Checked
 * against the schema and, for a user filter, the read rules.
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
			/** Every row the filter doesn't match (e.g. `_neq`, `_nin`, `_none`) */
			kind: 'not';
			filter: ResolvedFilterEntry;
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
			/** The comparison (e.g. `_eq`, `_in`, `_null`), one of the plan operators */
			operator: ConditionOperator;
			/** Whether both sides are compared in lower case (e.g. for `_icontains`) */
			insensitive: boolean;
			/** The value to compare with, cast when relevant (e.g. for numeric `'5'` to `5`). `null` for `_null`/`_empty` */
			value: unknown;
			/**
			 * One per table of the path whose field only some of its rows can read. `[]` for a system filter and under full
			 * access
			 */
			guards: ResolvedGuard[];
	  }
	| {
			/**
			 * Whether some of an o2m or o2a field's related rows match (e.g. `{ comments: { _some: { text: { _eq: 'a' } } } }`).
			 * `_none` is this inside a `not`
			 */
			kind: 'relational';
			/**
			 * The m2o and a2o hops that lead to the field holding the related rows (e.g. `author` in
			 * `{ author: { articles: { _some: … } } }`). Empty when the field is on the filtered collection
			 */
			prefix: Pick<ResolvedPath, 'parts' | 'hops'>;
			/** The hop (e.g. join) to the related rows */
			hop: ResolvedHop;
			/** The filter on the related rows */
			filter: ResolvedFilter;
			/**
			 * The related collection's cases that limit the rows that can match. `[]` for full access
			 */
			cases: ResolvedCase[];
			/**
			 * One per table of the prefix whose link field only some of its rows can read. `[]` for a system filter and under
			 * full access
			 */
			guards: ResolvedGuard[];
			/**
			 * The cases that grant the relational field on the table holding it, any one being enough. `[]` when every row
			 * can read it, for a system filter and under full access
			 */
			guard: ResolvedCase[];
	  };

/** The rows of one of a path's tables that can read the field the path reads there */
export interface ResolvedGuard {
	/** `0` for the filtered collection, `n` for the target of the path's nth hop */
	table: number;
	/** The cases that grant the field, any one being enough */
	cases: ResolvedCase[];
}

/**
 * Resolves and checks a filter, keeping its shape since the SQL mirrors it.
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

/** Resolves a field key through its nested keys, keeping only the first key at each level */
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
		reason: `"${operator}" can only be used on an o2m or o2a field, reached through m2o and a2o fields`,
	});

	const resolvedPath = resolvePath(ctx, collection, path, mode, nodePath, 'related');
	const hop = resolvedPath.hops.at(-1);
	const prefixHops = resolvedPath.hops.slice(0, -1);

	if (!hop || (hop.type !== 'o2m' && hop.type !== 'o2a')) throw placementError;
	if (prefixHops.some(({ type }) => type !== 'm2o' && type !== 'a2o')) throw placementError;

	const hopNodePath = [nodePath, ...path].filter(Boolean).join('.');
	const filter = resolveFilter(ctx, hop.to, (subFilter ?? {}) as Filter, mode, hopNodePath);
	const isFollow = mode === 'user' && isImplicitRelation(path.at(-1)!);
	const cases = ctx.rules ? getHopCases(ctx, hop, isFollow ? hopNodePath : undefined) : [];

	// An empty sub-filter adds no SQL, so its cases don't need to resolve
	if (!isObject(subFilter) || Object.keys(subFilter).length > 0) assertCasesResolve(hop.to, cases);

	// The relational field sits on the table the last hop leaves; the prefix's link fields on the tables before it
	const allGuards = mode === 'user' && ctx.rules ? resolveGuards(ctx, collection, resolvedPath) : [];
	const guard = allGuards.find(({ table }) => table === prefixHops.length)?.cases ?? [];
	const guards = allGuards.filter(({ table }) => table < prefixHops.length);

	const entry: ResolvedFilterEntry = {
		kind: 'relational',
		prefix: { parts: resolvedPath.parts.slice(0, -1), hops: prefixHops },
		hop,
		filter,
		cases,
		guards,
		guard,
	};

	return operator === '_none' ? { kind: 'not', filter: entry } : entry;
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

	const mapped = mapOperator(operator, value);

	const entry: ResolvedFilterEntry = {
		kind: 'conditional',
		path: resolvedPath,
		operator: mapped.operator,
		insensitive: mapped.insensitive,
		value: castValue(type, mapped),
		guards: mode === 'user' && ctx.rules ? resolveGuards(ctx, collection, resolvedPath) : [],
	};

	return mapped.negated ? { kind: 'not', filter: entry } : entry;
}

/**
 * The guards of a user path. A path that ends on a relation reads no field of the related rows.
 */
function resolveGuards(ctx: BuildContext, collection: string, path: ResolvedPath): ResolvedGuard[] {
	return getPathFields(collection, path).flatMap(({ collection: holder, field, table }) => {
		if (table === path.parts.length) return [];

		const access = resolveCases(ctx, holder, []);
		const { cases } = access;
		const granting = uniq(getGuardedBy(access, holder, field));

		// A row is only read through a rule, so when every rule grants the field, no row hides it
		if (granting.length === 0 || granting.length === cases.length) return [];

		for (const index of granting) assertCaseResolves(holder, cases[index]!);

		return [{ table, cases: granting.map((index) => cases[index]!) }];
	});
}

/** Casts the value to numbers when the field or function is numeric. Operators without a value are skipped */
function castValue(type: string, { operator, value }: MappedOperator): unknown {
	if (value === undefined || operator === '_json' || operator === '_null' || operator === '_empty') return value;

	const compareValue = Array.isArray(value) ? value.filter((entry) => entry !== undefined) : value;

	if (!['integer', 'float', 'decimal'].includes(type)) return compareValue;

	const toNumber = (entry: unknown) => {
		const number = Number(entry);
		if (Number.isNaN(number)) throw new InvalidQueryError({ reason: 'Invalid numeric value' });
		return number;
	};

	return Array.isArray(compareValue) ? compareValue.map(toNumber) : toNumber(compareValue);
}
