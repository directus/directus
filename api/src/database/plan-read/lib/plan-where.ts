import type { LOGICAL_FILTER_OPERATORS } from '@directus/constants';
import type { FieldFilterOperator } from '@directus/types';
import { toQueryOperator } from '../../build-ast/lib/map-operator.js';
import type { ResolvedCase } from '../../build-ast/lib/resolve-cases.js';
import type { ResolvedFilter, ResolvedFilterEntry, ResolvedGuard } from '../../build-ast/lib/resolve-filter.js';
import type { ResolvedHop } from '../../build-ast/lib/resolve-path.js';
import { generateAlias } from './generate-alias.js';
import { createJoinScope, type JoinScope, joinTables, type ReadRef } from './join-scope.js';
import { planExpr, type ReadExpr } from './plan-expr.js';
import type { ReadSource, ReadStatement } from './plan-statement.js';

/** Entries render in order, joined by the enclosing group's logical operator (`_and` at the top) */
export type ReadWhere = ReadWhereEntry[];

export type ReadWhereEntry =
	| { kind: 'logical'; operator: (typeof LOGICAL_FILTER_OPERATORS)[number]; filters: ReadWhere[] }
	| { kind: 'conditional'; expr: ReadExpr; operator: keyof FieldFilterOperator; value: unknown }
	/** `_some`: whether the outer key is among the keys the statement reads */
	| { kind: 'relational'; key: ReadExpr; statement: ReadStatement }
	/**
	 * Every row the filter doesn't return: `NOT (<filter>) OR <nullable> IS NULL`, as a comparison with `NULL` is neither
	 * true nor false. `nullable` is `null` when the expression can't be `NULL`.
	 */
	| { kind: 'not'; filter: ReadWhereEntry; nullable: ReadExpr | null }
	/** Relational count: `<count alias>.<fk> = <outer>.<pk>` */
	| { kind: 'link'; left: ReadRef; right: ReadRef }
	/** Parent keys, rendered as `_in` */
	| { kind: 'keys'; slot: number; expr: ReadExpr }
	| { kind: 'search'; query: string; fields: { expr: ReadExpr; when: ReadWhere | null }[] };

/**
 * Plans a user or system filter, claiming each condition's joins as the walk reaches it. A user `_or` holding `{}`
 * matches everything, so it's dropped along with its joins.
 */
export function planFilter(scope: JoinScope, filter: ResolvedFilter): ReadWhere {
	const where: ReadWhere = [];

	for (const entry of filter) {
		switch (entry.kind) {
			case 'not':
				where.push(...planNegated(scope, entry.filter));
				continue;
			case 'logical':
				if (entry.operator === '_or' && entry.filters.some((subFilter) => subFilter.length === 0)) continue;

				where.push({
					kind: 'logical',
					operator: entry.operator,
					filters: entry.filters.map((subFilter) => planFilter(scope, subFilter)),
				});

				continue;
			case 'conditional':
				where.push(...planCondition(scope, entry));
				continue;
			case 'relational':
				where.push(planRelational(scope, entry));
				continue;
		}
	}

	return where;
}

/**
 * `_not` of a condition or `_some`. `_null` and `_empty` are always true or false, so their negation stays a plain
 * `IS NOT NULL` or not empty.
 */
function planNegated(scope: JoinScope, entry: ResolvedFilterEntry): ReadWhere {
	switch (entry.kind) {
		case 'conditional': {
			const [condition] = planCondition(scope, entry);
			if (!condition) return [];

			if (entry.operator === '_null' || entry.operator === '_empty') {
				return [{ ...condition, operator: entry.operator === '_null' ? '_nnull' : '_nempty' }];
			}

			return [{ kind: 'not', filter: condition, nullable: condition.expr }];
		}

		case 'relational': {
			const relational = planRelational(scope, entry);
			// The primary key of the filtered table is never `NULL`, a key read through an m2o or a2o can be
			const nullable = entry.prefix.hops.length > 0 ? relational.key : null;

			return [{ kind: 'not', filter: relational, nullable }];
		}

		default:
			throw new Error(`Can't negate a ${entry.kind} filter entry`);
	}
}

/** A condition, or none when it has no value to compare, like a GraphQL variable left out */
function planCondition(
	scope: JoinScope,
	entry: Extract<ResolvedFilterEntry, { kind: 'conditional' }>,
): Extract<ReadWhereEntry, { kind: 'conditional' }>[] {
	const { operator, insensitive, value } = entry;
	const takesValue = operator !== '_null' && operator !== '_empty';

	if (takesValue && !hasComparableValue(operator, value)) return [];

	return [
		{
			kind: 'conditional',
			expr: guardedPathExpr(scope, entry),
			operator: toQueryOperator({ operator, insensitive, negated: false }) as keyof FieldFilterOperator,
			value: takesValue ? value : true,
		},
	];
}

function hasComparableValue(operator: string, value: unknown): boolean {
	if (value === undefined) return false;
	if (operator !== '_between') return true;

	const list = typeof value === 'string' ? value.split(',') : value;
	return Array.isArray(list) && list.length === 2;
}

/**
 * `_some`/`_none`: whether the key of the table holding the relational field is among the related keys. A prefix of m2o
 * and a2o hops is joined like a condition's path, and a key the user can't read through it is `NULL`.
 */
function planRelational(
	scope: JoinScope,
	entry: Extract<ResolvedFilterEntry, { kind: 'relational' }>,
): Extract<ReadWhereEntry, { kind: 'relational' }> {
	const { prefix, hop, guards } = entry;
	const tables = joinTables(scope, prefix);
	const ref: ReadRef = { table: tables.at(-1)!, column: hop.fromKey };
	// The related keys are cast to text for an o2a hop
	const key: ReadExpr = hop.type === 'o2a' ? { kind: 'castKey', ref } : { kind: 'ref', ref };

	return {
		kind: 'relational',
		key: withGuards(scope, prefix.hops, tables, key, guards),
		statement: planRelatedKeys(entry, tables.at(-1)!),
	};
}

/**
 * A statement's cases as a single `_or`, or `null` without cases. A `{}` case matches every row, so the cases add no
 * WHERE; a CASE WHEN that needs their joins claims them itself.
 */
export function planCases(scope: JoinScope, cases: ResolvedCase[]): ReadWhere | null {
	if (cases.length === 0) return null;
	if (cases.some(({ rule }) => Object.keys(rule).length === 0)) return [];

	return [
		{ kind: 'logical', operator: '_or', filters: cases.map((resolved) => planFilter(scope, caseFilter(resolved))) },
	];
}

/** The rows a column's cases allow, as a single `_or` that's dropped when it holds `{}` */
export function planWhen(scope: JoinScope, cases: ResolvedCase[], guardedBy: number[]): ReadWhere {
	return planFilter(scope, [
		{ kind: 'logical', operator: '_or', filters: guardedBy.map((index) => caseFilter(cases[index]!)) },
	]);
}

/** The build has already thrown for any rule that doesn't resolve where its WHERE is needed */
function caseFilter(resolved: ResolvedCase): ResolvedFilter {
	if ('error' in resolved) throw resolved.error;
	return resolved.filter;
}

/** ANDs a filter with the cases; either may be missing */
export function withCases(filter: ReadWhere | null, cases: ReadWhere | null): ReadWhere {
	if (filter && cases) return [{ kind: 'logical', operator: '_and', filters: [filter, cases] }];
	return filter ?? cases ?? [];
}

/** A condition's expression, with its joins claimed and its guards applied */
function guardedPathExpr(
	scope: JoinScope,
	{ path, guards }: Extract<ResolvedFilterEntry, { kind: 'conditional' }>,
): ReadExpr {
	const tables = joinTables(scope, path);
	const expr = planExpr(tables.at(-1)!, path.hops.at(-1)?.to ?? scope.source.collection, path);

	return withGuards(scope, path.hops, tables, expr, guards);
}

/**
 * Wraps an expression read through a path in `CASE WHEN <guards> THEN <expr> END`. The filtered table's guard is its
 * cases inline, a joined table's whether its key is among the keys of the rows the cases allow.
 */
function withGuards(
	scope: JoinScope,
	hops: ResolvedHop[],
	tables: string[],
	expr: ReadExpr,
	guards: ResolvedGuard[],
): ReadExpr {
	if (guards.length === 0) return expr;

	const where = guards.flatMap(({ table, cases }): ReadWhere => {
		if (table === 0) {
			return planFilter(scope, [{ kind: 'logical', operator: '_or', filters: cases.map(caseFilter) }]);
		}

		const hop = hops[table - 1]!;
		const target = { collection: hop.to, key: hop.keyColumns[0]! };

		return [
			{
				kind: 'relational',
				key: { kind: 'ref', ref: { table: tables[table]!, column: target.key } },
				statement: planAllowedKeys(target, cases, { guarded: tables[table]! }),
			},
		];
	});

	return { kind: 'when', expr, where };
}

/**
 * The related keys a `_some`/`_none` matches, read under their own alias.
 */
function planRelatedKeys(
	{ hop, filter, cases, guard }: Extract<ResolvedFilterEntry, { kind: 'relational' }>,
	parent: string,
): ReadStatement {
	// Named by how the hop joins; the rows it matches are limited by the entry's cases
	const { keyColumns: _keyColumns, cases: _cases, ...join } = hop;

	const source: ReadSource = {
		collection: hop.to,
		alias: generateAlias(JSON.stringify({ parent, hop: join })),
	};

	const sub = createJoinScope(source);
	const keyRef: ReadRef = { table: source.alias, column: hop.toKey };
	const key: ReadExpr = { kind: 'ref', ref: keyRef };
	// The outer key is cast for an o2a hop, so a key column without a text type is cast to match
	const selected: ReadExpr = hop.type === 'o2a' && !hop.textKey ? { kind: 'castKey', ref: keyRef } : key;

	const where: ReadWhere = [{ kind: 'conditional', expr: key, operator: '_nnull', value: true }];

	if (hop.collectionField) {
		const collectionField: ReadExpr = { kind: 'ref', ref: { table: source.alias, column: hop.collectionField } };
		where.push({ kind: 'conditional', expr: collectionField, operator: '_eq', value: hop.from });
	}

	where.push(...withCases(planFilter(sub, filter), planCases(sub, cases)));

	// Only an alias field is guarded, whose hop is an o2m: its related key is the parent's primary key
	if (guard.length > 0) {
		where.push({
			kind: 'relational',
			key: { kind: 'ref', ref: keyRef },
			statement: planAllowedKeys({ collection: hop.from, key: hop.fromKey }, guard, { guard: source.alias }),
		});
	}

	return {
		source,
		joins: sub.joins,
		where,
		select: [{ kind: 'expr', expr: selected, as: hop.toKey }],
		distinct: false,
		group: null,
		order: [],
		pagination: null,
		aggregate: false,
		wrapper: null,
		perParent: null,
	};
}

/**
 * The keys of the rows of a collection that any of the cases allows, read under an alias named by `name`
 */
export function planAllowedKeys(
	{ collection, key }: { collection: string; key: string },
	cases: ResolvedCase[],
	name: Record<string, string>,
): ReadStatement {
	const source: ReadSource = { collection, alias: generateAlias(JSON.stringify(name)) };
	const sub = createJoinScope(source);
	const where = planCases(sub, cases) ?? [];

	return {
		source,
		joins: sub.joins,
		where,
		select: [{ kind: 'expr', expr: { kind: 'ref', ref: { table: source.alias, column: key } }, as: key }],
		distinct: false,
		group: null,
		order: [],
		pagination: null,
		aggregate: false,
		wrapper: null,
		perParent: null,
	};
}
