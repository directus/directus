import type { LOGICAL_FILTER_OPERATORS, RELATIONAL_FILTER_OPERATORS } from '@directus/constants';
import { InvalidQueryError } from '@directus/errors';
import type { FieldFunction, Filter } from '@directus/types';
import { getOutputTypeForFunction, isImplicitRelation, isObject } from '@directus/utils';
import { uniq } from 'lodash-es';
import { parseJsonPath } from '../../helpers/fn/json/parse-function.js';
import type { BuildContext } from '../build-ast.js';
import { validateOperator } from '../utils/validate-operator.js';
import { CONDITION_OPERATORS, mapOperator, type MappedOperator, type PlanOperator } from './map-operator.js';
import { normalizeFilter } from './normalize-filter.js';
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
			operator: PlanOperator;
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
 * Normalizes, resolves and checks a filter, keeping the normalized shape since the SQL mirrors it.
 */
export function resolveFilter(
	ctx: BuildContext,
	collection: string,
	filter: Filter,
	mode: PathMode,
	nodePath: string,
): ResolvedFilter {
	return resolveNormalized(ctx, collection, normalizeFilter(ctx, collection, filter, mode), mode, nodePath);
}

function resolveNormalized(
	ctx: BuildContext,
	collection: string,
	filter: Filter,
	mode: PathMode,
	nodePath: string,
): ResolvedFilter {
	const entries: ResolvedFilter = [];

	for (const [key, value] of Object.entries(filter)) {
		if (key === '_and' || key === '_or') {
			entries.push({
				kind: 'logical',
				operator: key,
				filters: (value as Filter[]).map((subFilter) => resolveNormalized(ctx, collection, subFilter, mode, nodePath)),
			});

			continue;
		}

		// TODO (#16189) below the top level, a key starting with `_` is never read as a field name
		const entry = resolveFieldEntry(ctx, collection, [key], value, mode, nodePath);

		// A key with no condition still counts, so an `_or` holding it isn't read as `{}`
		entries.push(entry ?? { kind: 'logical', operator: '_and', filters: [] });
	}

	return entries;
}

/** Resolves a field key through its nested keys; normalized, every object holds a single key */
function resolveFieldEntry(
	ctx: BuildContext,
	collection: string,
	path: string[],
	value: unknown,
	mode: PathMode,
	nodePath: string,
): ResolvedFilterEntry | null {
	// A top-level key starting with `_` is both the field and the operator
	if (path.length === 1 && path[0]!.startsWith('_')) {
		return resolveCondition(ctx, collection, path, path[0]!, value, mode, nodePath);
	}

	if (!isObject(value)) return resolveCondition(ctx, collection, path, '_eq', value, mode, nodePath);

	const [entry] = Object.entries(value);
	if (!entry) return null;

	const [childKey, childValue] = entry;

	if (childKey === '_some' || childKey === '_none') {
		return resolveRelationalEntry(ctx, collection, path, childKey, childValue, mode, nodePath);
	}

	if (childKey.startsWith('_')) return resolveCondition(ctx, collection, path, childKey, childValue, mode, nodePath);

	return resolveFieldEntry(ctx, collection, [...path, childKey], childValue, mode, nodePath);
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
	const filter = resolveNormalized(ctx, hop.to, (subFilter ?? {}) as Filter, mode, hopNodePath);
	const isFollow = mode === 'user' && isImplicitRelation(path.at(-1)!);
	const cases = ctx.rules ? getHopCases(ctx, hop, isFollow ? hopNodePath : undefined) : [];

	assertCasesResolve(hop.to, cases);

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

	// Normalizing reads every o2m or o2a in a filter as `_some` or `_none`, whose related rows are a subquery
	if (resolvedPath.hops.some(({ type }) => type === 'o2m' || type === 'o2a')) {
		throw new Error(`Unexpected o2m or o2a in the filter path "${path.join('.')}"`);
	}

	let type = info.type;

	if (fn?.kind === 'column') type = getOutputTypeForFunction(fn.name as FieldFunction);
	if (fn?.kind === 'relationalCount') type = 'integer';

	validateOperator(type, operator, fn ? undefined : info.special);

	const guards = mode === 'user' && ctx.rules ? resolveGuards(ctx, collection, resolvedPath) : [];

	if (operator === '_json') return resolveJsonFilter(resolvedPath, guards, value as Record<string, unknown>);

	return toCondition(resolvedPath, guards, mapOperator(operator, value), type);
}

function toCondition(
	path: ResolvedPath,
	guards: ResolvedGuard[],
	mapped: MappedOperator,
	type: string | null,
): ResolvedFilterEntry {
	const entry: ResolvedFilterEntry = {
		kind: 'conditional',
		path,
		operator: mapped.operator,
		insensitive: mapped.insensitive,
		value: type === null ? mapped.value : castValue(type, mapped),
		guards,
	};

	return mapped.negated ? { kind: 'not', filter: entry } : entry;
}

/**
 * A `_json` filter: each JSON path is a condition on the value at that path, like `json(data, a)`, with its operators
 * mapped like any other condition. The keys of an object are ANDed.
 */
function resolveJsonFilter(
	path: ResolvedPath,
	guards: ResolvedGuard[],
	jsonFilter: Record<string, unknown>,
	jsonPath: string | null = null,
): ResolvedFilterEntry {
	const entries = Object.entries(jsonFilter).map(([key, value]): ResolvedFilterEntry => {
		if (key === '_and' || key === '_or') {
			return {
				kind: 'logical',
				operator: key,
				filters: (value as Record<string, unknown>[]).map((sub) => [resolveJsonFilter(path, guards, sub, jsonPath)]),
			};
		}

		if (jsonPath === null) {
			if (!isObject(value)) {
				throw new InvalidQueryError({ reason: `"_json" inner filter for path "${key}" must be an object` });
			}

			return resolveJsonFilter(path, guards, value, parseJsonPath(key));
		}

		if (!CONDITION_OPERATORS.includes(key)) {
			throw new InvalidQueryError({ reason: `"${key}" can't be used inside a "_json" filter` });
		}

		const numeric = typeof value === 'number' || (Array.isArray(value) && typeof value[0] === 'number');

		const fn = {
			kind: 'json' as const,
			path: jsonPath,
			returnType: numeric ? ('numeric' as const) : ('text' as const),
		};

		return toCondition({ ...path, fn }, guards, mapOperator(key, value), null);
	});

	return entries.length === 1 ? entries[0]! : { kind: 'logical', operator: '_and', filters: entries.map((e) => [e]) };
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
	if (value === undefined || operator === '_null' || operator === '_empty') return value;

	const compareValue = Array.isArray(value) ? value.filter((entry) => entry !== undefined) : value;

	if (!['integer', 'float', 'decimal'].includes(type)) return compareValue;

	const toNumber = (entry: unknown) => {
		const number = Number(entry);
		if (Number.isNaN(number)) throw new InvalidQueryError({ reason: 'Invalid numeric value' });
		return number;
	};

	return Array.isArray(compareValue) ? compareValue.map(toNumber) : toNumber(compareValue);
}
