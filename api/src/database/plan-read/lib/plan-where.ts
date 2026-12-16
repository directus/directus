import type { ResolvedCase } from '../../build-ast/lib/resolve-cases.js';
import type { ResolvedFilter, ResolvedFilterEntry } from '../../build-ast/lib/resolve-filter.js';
import type { ResolvedPath } from '../../build-ast/lib/resolve-path.js';
import { generateAlias } from './generate-alias.js';
import { createJoinScope, joinPath, type JoinScope, type ReadRef } from './join-scope.js';
import { planExpr, type ReadExpr } from './plan-expr.js';
import type { ReadSource, ReadStatement } from './plan-statement.js';

/** Entries render in order, joined by the enclosing group's logical operator (`and` at the top) */
export type ReadWhere = ReadWhereEntry[];

export type ReadWhereEntry =
	| { kind: 'and' | 'or'; children: ReadWhere[] }
	| { kind: 'condition'; expr: ReadExpr; operator: string; value: unknown }
	| { kind: 'some' | 'none'; key: ReadRef; cast: boolean; statement: ReadStatement }
	/** Relational count: `<count alias>.<fk> = <outer>.<pk>` */
	| { kind: 'link'; left: ReadRef; right: ReadRef }
	/** Parent keys, rendered as `_in`. `merge` holds the user's `_in` values, which the keys merge into by position. */
	| { kind: 'keys'; slot: number; expr: ReadExpr; merge: unknown[] | null }
	| { kind: 'search'; query: string; fields: { expr: ReadExpr; when: ReadWhere | null }[] };

/**
 * Plans a user or system filter, claiming each condition's joins as the walk reaches it. A user `_or` holding `{}`
 * matches everything, so it's dropped along with its joins.
 */
export function planFilter(scope: JoinScope, filter: ResolvedFilter): ReadWhere {
	const where: ReadWhere = [];

	for (const entry of filter) {
		switch (entry.kind) {
			case 'and':
			case 'or':
				if (entry.kind === 'or' && entry.children.some((child) => child.length === 0)) continue;

				where.push({ kind: entry.kind, children: entry.children.map((child) => planFilter(scope, child)) });
				continue;
			case 'condition':
				where.push({
					kind: 'condition',
					expr: pathExpr(scope, entry.path),
					operator: entry.operator,
					value: entry.value,
				});

				continue;
			case 'some':
			case 'none':
				// An empty subfilter is a no-op
				if (entry.filter.length === 0) continue;

				where.push({
					kind: entry.kind,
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
 * A statement's cases as a single `_or`, or `null` without cases. A `{}` case matches every row, so the others add no
 * WHERE, but they keep their joins for the CASE WHEN.
 */
export function planCases(scope: JoinScope, cases: ResolvedCase[]): ReadWhere | null {
	if (cases.length === 0) return null;

	if (cases.some(({ rule }) => Object.keys(rule).length === 0)) {
		for (const resolved of cases) {
			if ('error' in resolved) {
				for (const path of resolved.joins) joinPath(scope, path);
			} else {
				planFilter(scope, resolved.filter);
			}
		}

		return [];
	}

	return [{ kind: 'or', children: cases.map((resolved) => planFilter(scope, caseFilter(resolved))) }];
}

/** The rows a column's cases allow, as a single `_or` that's dropped when it holds `{}` */
export function planWhen(scope: JoinScope, cases: ResolvedCase[], guardedBy: number[]): ReadWhere {
	return planFilter(scope, [{ kind: 'or', children: guardedBy.map((index) => caseFilter(cases[index]!)) }]);
}

/** The build has already thrown for any rule that doesn't resolve where its WHERE is needed */
function caseFilter(resolved: ResolvedCase): ResolvedFilter {
	if ('error' in resolved) throw resolved.error;
	return resolved.filter;
}

/** ANDs a filter with the cases; either may be missing */
export function withCases(filter: ReadWhere | null, cases: ReadWhere | null): ReadWhere {
	if (filter && cases) return [{ kind: 'and', children: [filter, cases] }];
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
	{ kind, hop, filter, cases }: Extract<ResolvedFilterEntry, { kind: 'some' | 'none' }>,
): ReadStatement {
	const source: ReadSource = {
		collection: hop.to,
		alias: generateAlias(JSON.stringify({ parent: scope.source.alias, hop, kind })),
	};

	const sub = createJoinScope(source);
	const key: ReadExpr = { kind: 'ref', ref: { table: source.alias, column: hop.toKey } };

	const where: ReadWhere = [{ kind: 'condition', expr: key, operator: '_nnull', value: true }];

	if (hop.collectionField) {
		const collectionField: ReadExpr = { kind: 'ref', ref: { table: source.alias, column: hop.collectionField } };
		where.push({ kind: 'condition', expr: collectionField, operator: '_eq', value: hop.from });
	}

	where.push(...withCases(planFilter(sub, filter), planCases(sub, cases)));

	return {
		source,
		joins: sub.joins,
		where,
		select: [{ kind: 'expr', expr: key, as: hop.toKey }],
		distinct: false,
		group: null,
		order: [],
		pagination: null,
		aggregate: false,
		wrapper: null,
		perParent: null,
	};
}
