import type { LOGICAL_FILTER_OPERATORS, RELATIONAL_FILTER_OPERATORS } from '@directus/constants';
import type { FieldFilterOperator } from '@directus/types';
import type { ResolvedCase } from '../../build-ast/lib/resolve-cases.js';
import type { ResolvedFilter, ResolvedFilterEntry } from '../../build-ast/lib/resolve-filter.js';
import type { ResolvedPath } from '../../build-ast/lib/resolve-path.js';
import { generateAlias } from './generate-alias.js';
import { createJoinScope, joinPath, type JoinScope, type ReadRef } from './join-scope.js';
import { planExpr, type ReadExpr } from './plan-expr.js';
import type { ReadSource, ReadStatement } from './plan-statement.js';

/** Entries render in order, joined by the enclosing group's logical operator (`_and` at the top) */
export type ReadWhere = ReadWhereEntry[];

export type ReadWhereEntry =
	| { kind: 'logical'; operator: (typeof LOGICAL_FILTER_OPERATORS)[number]; filters: ReadWhere[] }
	| { kind: 'conditional'; expr: ReadExpr; operator: keyof FieldFilterOperator; value: unknown }
	| {
			kind: 'relational';
			operator: (typeof RELATIONAL_FILTER_OPERATORS)[number];
			key: ReadRef;
			cast: boolean;
			statement: ReadStatement;
	  }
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
			case 'logical':
				if (entry.operator === '_or' && entry.filters.some((subFilter) => subFilter.length === 0)) continue;

				where.push({
					kind: 'logical',
					operator: entry.operator,
					filters: entry.filters.map((subFilter) => planFilter(scope, subFilter)),
				});

				continue;
			case 'conditional':
				where.push({
					kind: 'conditional',
					expr: pathExpr(scope, entry.path),
					operator: entry.operator,
					value: entry.value,
				});

				continue;
			case 'relational':
				// An empty subfilter is a no-op
				if (entry.filter.length === 0) continue;

				where.push({
					kind: 'relational',
					operator: entry.operator,
					key: { table: scope.source.alias, column: entry.hop.fromKey },
					cast: entry.hop.type === 'o2a',
					statement: planRelatedKeys(scope, entry),
				});

				continue;
		}
	}

	return where;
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

/** A path's expression, with its joins claimed */
export function pathExpr(scope: JoinScope, path: ResolvedPath, options?: { jsonReturnType?: 'text' }): ReadExpr {
	const table = joinPath(scope, path);
	const collection = path.hops.at(-1)?.to ?? scope.source.collection;

	return planExpr(table, collection, path, options);
}

/** The related keys a `_some`/`_none` matches, read under their own alias */
function planRelatedKeys(
	scope: JoinScope,
	{ operator, hop, filter, cases }: Extract<ResolvedFilterEntry, { kind: 'relational' }>,
): ReadStatement {
	// Named by how the hop joins; the rows it matches are limited by the entry's cases
	const { keyColumns: _keyColumns, cases: _cases, ...join } = hop;

	const source: ReadSource = {
		collection: hop.to,
		alias: generateAlias(JSON.stringify({ parent: scope.source.alias, hop: join, operator })),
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
