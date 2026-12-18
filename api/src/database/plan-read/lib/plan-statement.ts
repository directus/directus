import type { Query } from '@directus/types';
import { splitFieldPath } from '../../../utils/split-field-path.js';
import type { ASTNode, ResolvedColumn, ResolvedRelation } from '../../build-ast/lib/build-node.js';
import { findGroupIndex } from '../../build-ast/lib/resolve-query.js';
import type { ResolvedSort } from '../../build-ast/lib/resolve-sort.js';
import { generateQueryAlias } from './generate-alias.js';
import {
	createJoinScope,
	joinPath,
	type JoinScope,
	type ReadJoin,
	type ReadJoinCondition,
	type ReadRef,
} from './join-scope.js';
import { planExpr, type ReadExpr } from './plan-expr.js';
import { planSearch } from './plan-search.js';
import { planCases, planFilter, planWhen, type ReadWhere, withCases } from './plan-where.js';

export interface ReadSource {
	collection: string;
	/** The root's alias is its collection, so its SQL names the bare table */
	alias: string;
}

export interface ReadStatement {
	source: ReadSource;
	/** In the order they were claimed */
	joins: ReadJoin[];
	where: ReadWhere;
	/** In select order */
	select: ReadSelect[];
	distinct: boolean;
	group: ReadGroup | null;
	order: ReadOrder[];
	/** `null` for subqueries: `_some`/`_none` and relational counts */
	pagination: ReadPagination | null;
	/** Planned as an aggregate or group query */
	aggregate: boolean;
	/** Set when this statement is the inner query of the inner/wrapper form */
	wrapper: ReadWrapper | null;
	/** An o2m node's limit, offset and page, applied per parent in SQL; `null` when the merge slices instead */
	perParent: ReadPerParent | null;
}

/**
 * The rows the node's limit, offset and page keep for each parent: `skip < ROW_NUMBER() <= skip + limit` within the
 * parent's partition, ordered by the node's order, then the row key.
 */
export interface ReadPerParent {
	partition: ReadRef;
	keyColumn: ReadRef;
	skip: number;
	limit: number;
}

export interface ReadPagination {
	limit: number;
	offset: number | null;
	page: number | null;
}

export type ReadSelect =
	/** A column, sort column, CASE WHEN or relation access flag */
	| { kind: 'expr'; expr: ReadExpr; as: string }
	/**
	 * A list column uses Knex's list form, `count(distinct(<column>))`, as `filterCount` writes it; an expression is a
	 * field's function (e.g. `max(year(published_on))`)
	 */
	| { kind: 'aggregate'; method: string; column: ReadRef | [ReadRef] | ReadExpr | '*'; as: string | null }
	| { kind: 'rowNumber'; as: string; partition: ReadRef; order: ReadOrder[] }
	/** Inner query: `COUNT(CASE WHEN …) AS <prefix>_<alias>` */
	| { kind: 'countWhen'; expr: ReadExpr; as: string }
	/** Wrapper: `CASE WHEN inner.<flag> > 0 THEN <expr> END` */
	| { kind: 'innerFlag'; flag: string; expr: ReadExpr; as: string };

export interface ReadOrder {
	expr: ReadExpr;
	order: 'asc' | 'desc';
	/** The select alias of an inner query's sort column; null elsewhere */
	as: string | null;
}

export interface ReadGroup {
	by: ReadExpr[];
	/** Inner query: let the dialect add the sort columns */
	sortFields: { relational: boolean } | null;
}

/** Wraps an inner query whose joins repeat rows, joining its distinct row keys back to the source */
export interface ReadWrapper {
	/** Matches the source's row key to the inner query's */
	on: ReadJoinCondition[];
	select: ReadSelect[];
	order: ReadOrder[];
	/** For a multi-relational sort: keep only the first row per item, then apply the limit */
	firstRow: boolean;
}

interface PlannedColumn {
	expr: ReadExpr;
	as: string;
	/** The rows its cases allow; `null` when every readable row may read it */
	when: ReadWhere | null;
}

interface PlannedSort {
	expr: ReadExpr;
	order: 'asc' | 'desc';
	/** The column as the sort names it, hashed into the inner query's sort aliases */
	text: string;
}

const ROW_NUMBER = 'directus_row_number';
const AGGREGATE_METHODS = ['count', 'countDistinct', 'avg', 'avgDistinct', 'sum', 'sumDistinct', 'min', 'max'];

export interface PlanOptions {
	/** Each column reads as `1` where the field is readable on that row (`validateItemAccess`) */
	flagsOnly?: boolean;
	/** Count the rows instead (`MetaService.filterCount`) */
	count?: boolean;
}

/**
 * The column a guarded relation's access flag is selected as. An o2m uses its field key, which its list then replaces.
 * An m2o or a2o field key can name its foreign key column, which the merges still read, so its flag gets a name of
 * its own.
 */
export function getAccessFlag(relation: ResolvedRelation): string {
	return relation.type === 'o2m' ? relation.fieldKey : `directus_flag_${relation.fieldKey}`;
}

/** Plans the statement that reads a node. `linkColumn` is the column the parent keys match, `null` at the root. */
export function planStatement(node: ASTNode, linkColumn: string | null, options: PlanOptions = {}): ReadStatement {
	const source: ReadSource = { collection: node.collection, alias: node.collection };
	const scope = createJoinScope(source);
	const { query } = node;

	const sorts = (query.sort ?? []).map((sort) => planSort(scope, sort));
	const multiRelationalSort = scope.toMany > 0;
	const toManyBeforeFilter = scope.toMany;

	const filter = linkColumn
		? planKeyedFilter(scope, node, linkColumn)
		: query.filter && planFilter(scope, query.filter);

	const where = withCases(filter, planCases(scope, node.cases));

	if (options.count) return planCountStatement(node, scope, where);

	if (query.aggregates !== null || query.group !== null) return planAggregateStatement(node, scope, sorts, where);

	const columns = planColumns(scope, node, options.flagsOnly ?? false);

	const flags: PlannedColumn[] = node.relations
		.filter((child) => child.guardedBy.length > 0)
		.map((child) => ({
			expr: { kind: 'one' },
			as: getAccessFlag(child),
			when: planWhen(scope, node.cases, child.guardedBy),
		}));

	// Last, so joins that only the search rules need come after all the others
	if (query.search) where.push(planSearch(scope, query.search));

	const multiRelationalFilter = scope.toMany > toManyBeforeFilter;

	const statement: ReadStatement = {
		source,
		joins: scope.joins,
		where,
		select: [...columns, ...flags].map(selectColumn),
		distinct: false,
		group: null,
		order: sorts.map(({ expr, order }) => ({ expr, order, as: null })),
		pagination: { limit: query.limit, offset: query.offset, page: query.page },
		aggregate: false,
		wrapper: null,
		perParent: null,
	};

	if (!multiRelationalSort && !multiRelationalFilter) return statement;

	return planInnerQuery(statement, node, sorts, columns, flags, multiRelationalSort);
}

/** The node filter ANDed with the parent keys in slot 0 */
function planKeyedFilter(scope: JoinScope, node: ASTNode, linkColumn: string): ReadWhere {
	const info = node.columns.find(({ fieldKey }) => fieldKey === linkColumn)?.field;

	const expr: ReadExpr = info
		? planExpr(scope.source.alias, scope.source.collection, { field: info, fn: null })
		: { kind: 'ref', ref: { table: scope.source.alias, column: linkColumn } };

	return [...planFilter(scope, node.query.filter ?? []), { kind: 'keys', slot: 0, expr }];
}

/**
 * An aggregate or group query: the aggregates, then the grouped columns. When joins repeat rows, distinct items are
 * counted.
 */
function planAggregateStatement(
	node: ASTNode,
	scope: JoinScope,
	sorts: PlannedSort[],
	where: ReadWhere,
): ReadStatement {
	const { source } = scope;
	const { query } = node;
	// First, so the aggregates see the joins the columns claim
	const columns = planColumns(scope, node, false);
	const aggregates = planAggregates(node, source, scope.joins.length > 0, scope.toMany > 0);

	const hasCaseWhen =
		node.columns.some(({ guardedBy }) => guardedBy.length > 0) ||
		node.relations.some(({ type, guardedBy }) => type === 'o2m' && guardedBy.length > 0);

	let group: ReadGroup | null = null;

	if (query.group) {
		const by = query.group.map((path): ReadExpr => {
			const expr = planExpr(source.alias, source.collection, path);
			if (!hasCaseWhen) return expr;

			const index = node.columns.findIndex(({ fieldKey }) => fieldKey === path.parts.join('.'));
			const { guardedBy } = node.columns[index]!;

			const selected: ReadExpr =
				guardedBy.length > 0 ? { kind: 'when', expr, where: planWhen(scope, node.cases, guardedBy) } : expr;

			// Group by select position (after the aggregates) where the dialect allows it
			return { kind: 'position', position: index + 1 + aggregates.length, expr: selected };
		});

		group = { by, sortFields: null };
	}

	// A grouped query sorts by a group field or an aggregate; a group field orders by the group's own expression
	const order: ReadOrder[] = sorts.map(({ expr, order }, index) => {
		const path = query.sort![index]!.path;
		const position = path && query.group ? findGroupIndex(query.group, path) : -1;

		return { expr: position === -1 ? expr : group!.by[position]!, order, as: null };
	});

	if (query.search) where.push(planSearch(scope, query.search));

	return {
		source,
		joins: scope.joins,
		where,
		select: [...aggregates, ...columns.map(selectColumn)],
		distinct: false,
		group,
		order,
		pagination: { limit: query.limit, offset: query.offset, page: query.page },
		aggregate: true,
		wrapper: null,
		perParent: null,
	};
}

/** The count for `filterCount`: distinct row keys whenever there's a join, unlike the `countAll` aggregate */
function planCountStatement(node: ASTNode, scope: JoinScope, where: ReadWhere): ReadStatement {
	const { source } = scope;

	if (node.query.search) where.push(planSearch(scope, node.query.search));

	const select: ReadSelect =
		scope.joins.length > 0
			? {
					kind: 'aggregate',
					method: 'countDistinct',
					column: [{ table: source.alias, column: node.keyColumns[0]! }],
					as: 'count',
				}
			: { kind: 'aggregate', method: 'count', column: '*', as: 'count' };

	return {
		source,
		joins: scope.joins,
		where,
		select: [select],
		distinct: false,
		group: null,
		order: [],
		pagination: null,
		aggregate: false,
		wrapper: null,
		perParent: null,
	};
}

/** The aggregate selects, each under the alias its result is read by */
function planAggregates(node: ASTNode, source: ReadSource, hasJoins: boolean, dedupe: boolean): ReadSelect[] {
	const keyColumn: ReadRef = { table: source.alias, column: node.keyColumns[0]! };
	const selects: ReadSelect[] = [];
	let countAll = false;

	for (const { fn, path } of node.query.aggregates ?? []) {
		// As written, so a function's result keeps its own name (e.g. `max->year(published_on)`)
		const field = path?.parts.join('.') ?? '*';

		let column: ReadRef | ReadExpr | '*' = '*';
		if (path?.fn) column = planExpr(source.alias, source.collection, path);
		else if (path) column = { table: source.alias, column: path.field.field };

		if (fn === 'countAll') {
			if (countAll) continue;
			countAll = true;

			selects.push(
				dedupe
					? { kind: 'aggregate', method: 'countDistinct', column: keyColumn, as: 'countAll' }
					: { kind: 'aggregate', method: 'count', column: '*', as: 'countAll' },
			);

			continue;
		}

		if (fn === 'count' && dedupe && field === '*') {
			selects.push({ kind: 'aggregate', method: 'countDistinct', column: keyColumn, as: 'count' });
		} else if (fn === 'count' && dedupe && field === keyColumn.column) {
			selects.push({ kind: 'aggregate', method: 'countDistinct', column, as: `count->${field}` });
		} else if (fn === 'count' && field === '*') {
			selects.push({ kind: 'aggregate', method: 'count', column: '*', as: 'count' });
		} else if (fn === 'countDistinct' && !hasJoins && field === keyColumn.column) {
			// Keys are unique
			selects.push({ kind: 'aggregate', method: 'count', column, as: `countDistinct->${field}` });
		} else if (AGGREGATE_METHODS.includes(fn)) {
			selects.push({ kind: 'aggregate', method: fn, column, as: `${fn}->${field}` });
		}
	}

	return selects;
}

function planColumns(scope: JoinScope, node: ASTNode, flagsOnly: boolean): PlannedColumn[] {
	return node.columns.map((column) => ({
		expr: flagsOnly ? { kind: 'one' } : columnExpr(scope.source, column),
		as: column.as,
		when: column.guardedBy.length > 0 ? planWhen(scope, node.cases, column.guardedBy) : null,
	}));
}

/**
 * The inner/wrapper form: the inner query selects the distinct row keys and sort columns through the joins that repeat
 * rows, and the wrapper selects the columns for those keys. With CASE WHEN, the inner query groups by row key and
 * counts the rows that allow each column, and the wrapper selects a column only where that count isn't 0.
 */
function planInnerQuery(
	statement: ReadStatement,
	node: ASTNode,
	sorts: PlannedSort[],
	columns: PlannedColumn[],
	flags: PlannedColumn[],
	multiRelationalSort: boolean,
): ReadStatement {
	const { source } = statement;
	const keyColumn: ReadRef = { table: source.alias, column: node.keyColumns[0]! };

	const aliasQuery: Query = node.query.sort
		? { sort: node.query.sort.map(({ raw, order }) => (order === 'desc' ? `-${raw}` : raw)) }
		: {};

	const sortOrder: ReadOrder[] = sorts.map(({ expr, order, text }, index) => ({
		expr,
		order,
		as: generateQueryAlias(source.collection, aliasQuery, `sort_${index}_${text}_${order}`),
	}));

	const select: ReadSelect[] = [
		{ kind: 'expr', expr: { kind: 'ref', ref: keyColumn }, as: keyColumn.column },
		...sortOrder.map(({ expr, as }) => ({ kind: 'expr' as const, expr, as: as! })),
	];

	const order = [...sortOrder];

	if (multiRelationalSort) {
		select.push({ kind: 'rowNumber', as: ROW_NUMBER, partition: keyColumn, order: sortOrder });

		// The first row per item comes first, so the limit doesn't cut it off
		order.unshift({ expr: { kind: 'name', name: ROW_NUMBER }, order: 'asc', as: null });
	}

	const caseWhen = [...columns, ...flags].filter(({ when }) => when !== null);
	let wrapperSelect = columns.map(selectColumn);
	let group: ReadGroup | null = null;

	if (caseWhen.length > 0) {
		const prefix = generateQueryAlias(source.collection, aliasQuery, 'inner_case_when');

		for (const { as, when } of caseWhen) {
			select.push({
				kind: 'countWhen',
				expr: { kind: 'when', expr: { kind: 'one' }, where: when! },
				as: `${prefix}_${as}`,
			});
		}

		group = {
			by: [{ kind: 'ref', ref: keyColumn }],
			sortFields: { relational: multiRelationalSort || sorts.some(({ text }) => text.includes('.')) },
		};

		wrapperSelect = [
			...columns.filter(({ when }) => when === null).map(selectColumn),
			...caseWhen.map(({ expr, as }): ReadSelect => ({ kind: 'innerFlag', flag: `${prefix}_${as}`, expr, as })),
		];
	}

	return {
		...statement,
		select,
		// The group by makes the row keys distinct
		distinct: group === null,
		group,
		order,
		wrapper: {
			on: [{ kind: 'columns', left: keyColumn, right: { table: 'inner', column: keyColumn.column }, cast: null }],
			select: wrapperSelect,
			order: sortOrder.map(({ order, as }) => ({ expr: { kind: 'name', name: `inner.${as}` }, order, as: null })),
			firstRow: multiRelationalSort,
		},
	};
}

function selectColumn({ expr, as, when }: PlannedColumn): ReadSelect {
	return { kind: 'expr', expr: when ? { kind: 'when', expr, where: when } : expr, as };
}

/** Plans a sort and claims its joins. A node's own json columns sort as text. */
function planSort(scope: JoinScope, { raw, order, path }: ResolvedSort): PlannedSort {
	if (path === null) {
		const [fn, field] = splitFieldPath(raw) as [string, string | undefined];
		const name = fn === 'countAll' || (fn === 'count' && (!field || field === '*')) ? fn : `${fn}->${field}`;

		return { expr: { kind: 'name', name }, order, text: name };
	}

	if (path.hops.length === 0) {
		const expr = planExpr(scope.source.alias, scope.source.collection, path, { jsonReturnType: 'text' });
		return { expr, order, text: path.parts[0]! };
	}

	const table = joinPath(scope, path);
	const leaf = path.parts.length > path.hops.length ? path.parts.at(-1)! : path.field.field;

	return { expr: planExpr(table, path.hops.at(-1)!.to, path), order, text: `${table}.${leaf}` };
}

function columnExpr(source: ReadSource, column: ResolvedColumn): ReadExpr {
	if (column.field.type.startsWith('geometry')) return { kind: 'geometry', table: source.alias, field: column.field };
	return planExpr(source.alias, source.collection, column, { selected: true });
}
