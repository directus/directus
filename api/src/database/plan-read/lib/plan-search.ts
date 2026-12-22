import type { ResolvedSearch } from '../../build-ast/lib/resolve-search.js';
import type { JoinScope } from './join-scope.js';
import { planExpr } from './plan-expr.js';
import { planWhen, type ReadWhere, type ReadWhereEntry } from './plan-where.js';

/** The search against each field, limited to the rows its rules allow when they restrict it */
export function planSearch(scope: JoinScope, search: ResolvedSearch): Extract<ReadWhereEntry, { kind: 'search' }> {
	const { source } = scope;

	return {
		kind: 'search',
		query: search.query,
		fields: search.fields.map(({ field, guardedBy }) => ({
			expr: planExpr(source.alias, source.collection, { field, fn: null }),
			when: planSearchWhen(scope, search, guardedBy),
		})),
	};
}

function planSearchWhen(scope: JoinScope, { cases }: ResolvedSearch, guardedBy: number[]): ReadWhere | null {
	if (cases.length === 0 || guardedBy.length === 0) return null;

	// `{}` drops the rules, so the others needn't resolve
	if (guardedBy.some((index) => Object.keys(cases[index]!.rule).length === 0)) return [];

	return planWhen(scope, cases, guardedBy);
}
