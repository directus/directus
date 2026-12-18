import type { FieldOverview, Filter } from '@directus/types';
import type { ResolvedFunction, ResolvedPath } from '../../build-ast/lib/resolve-path.js';
import { generateRelationalQueryAlias } from './generate-alias.js';
import { createJoinScope, type ReadRef } from './join-scope.js';
import type { ReadSource, ReadStatement } from './plan-statement.js';
import { planCases, type ReadWhere } from './plan-where.js';

export type ReadFunction = Exclude<ResolvedFunction, { kind: 'relationalCount' }>;

export type ReadExpr =
	| {
			kind: 'column';
			/** Source or join alias */
			table: string;
			/** The collection behind `table` */
			collection: string;
			field: FieldOverview;
			fn: ReadFunction | null;
			/** Set when sorting on a node's own json column */
			jsonReturnType?: 'text';
	  }
	/** Only in selects, via `helpers.st.asText` */
	| { kind: 'geometry'; table: string; field: FieldOverview }
	/** A key column referenced without its field, for row keys and `_some`/`_none` subqueries */
	| { kind: 'ref'; ref: ReadRef }
	/** A key column cast with `castA2oPrimaryKey`, to compare with keys of any collection */
	| { kind: 'castKey'; ref: ReadRef }
	/** A relational count subquery */
	| { kind: 'count'; statement: ReadStatement }
	| { kind: 'one' }
	/** `(CASE WHEN <where> THEN <expr> END)` */
	| { kind: 'when'; expr: ReadExpr; where: ReadWhere }
	/** Groups by select position where the dialect allows it, otherwise by `expr` */
	| { kind: 'position'; position: number; expr: ReadExpr }
	/** A name for Knex to wrap, like `directus_row_number` or `inner.<alias>` */
	| { kind: 'name'; name: string };

/**
 * The expression for a path's leaf, read from `table`. `selected` marks a column of the node, whose count is read
 * under the counted collection's rules.
 */
export function planExpr(
	table: string,
	collection: string,
	leaf: Pick<ResolvedPath, 'field' | 'fn'>,
	options?: { jsonReturnType?: 'text'; selected?: boolean },
): ReadExpr {
	const { field: info, fn } = leaf;

	if (fn?.kind === 'relationalCount') {
		return { kind: 'count', statement: planCount(table, collection, info, fn, options?.selected ?? false) };
	}

	return {
		kind: 'column',
		table,
		collection,
		field: info,
		fn,
		...(options?.jsonReturnType && { jsonReturnType: options.jsonReturnType }),
	};
}

/** A relational count: the rows of the counted collection that point at the current row of `table` */
function planCount(
	table: string,
	collection: string,
	info: FieldOverview,
	{ hop, cases }: Extract<ResolvedFunction, { kind: 'relationalCount' }>,
	selected: boolean,
): ReadStatement {
	// A count hashes its cases into its alias; without any, a selected count hashes `null` and a filter's count nothing
	let filter: Filter | null | undefined;
	if (cases.length > 0) filter = { _or: cases.map(({ rule }) => rule) };
	else if (selected) filter = null;

	const source: ReadSource = {
		collection: hop.to,
		alias: generateRelationalQueryAlias(table, info.field, collection, filter),
	};

	const scope = createJoinScope(source);

	const where: ReadWhere = [
		{
			kind: 'link',
			left: { table: source.alias, column: hop.toKey },
			right: { table, column: hop.fromKey },
		},
		...(planCases(scope, cases) ?? []),
	];

	return {
		source,
		joins: scope.joins,
		where,
		select: [{ kind: 'aggregate', method: 'count', column: '*', as: null }],
		distinct: false,
		group: null,
		order: [],
		pagination: null,
		aggregate: false,
		wrapper: null,
		perParent: null,
	};
}
