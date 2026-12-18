import type { SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import type { ReadOrder, ReadPagination, ReadSelect, ReadStatement } from '../plan-read/lib/plan-statement.js';
import { applyLimit, applyOffset } from './lib/pagination.js';
import { createRenderContext, type RenderContext, renderExpr } from './lib/render-expr.js';
import { renderJoin, renderWhere } from './lib/render-where.js';
import { withPreprocessBindings } from './lib/with-preprocess-bindings.js';

const ROW_NUMBER = 'directus_row_number';
const O2M = 'directus_o2m';
const O2M_ROW = 'directus_o2m_row';
const O2M_KEY = 'directus_o2m_key';

export interface ReadParams {
	/** One list per key slot; `[]` at the root */
	keys: unknown[][];
	/** Replaces the statement's pagination, including the wrapper's limit; `null` keeps it */
	pagination: ReadPagination | null;
}

/** Builds the Knex query for a planned statement */
export function renderStatement(
	statement: ReadStatement,
	params: ReadParams,
	context: { knex: Knex; schema: SchemaOverview },
): Knex.QueryBuilder {
	const renderContext = createRenderContext(context, params.keys);

	if (statement.perParent) return renderPerParent(statement, params.pagination, renderContext);

	const pagination = params.pagination ?? statement.pagination;

	return renderInto(renderContext.knex.queryBuilder(), statement, pagination, renderContext);
}

/**
 * An o2m statement cut per parent. The statement runs without its order and pagination, which MSSQL refuses in a
 * derived table; its rows are numbered within each parent, and each parent's window is kept in parent and row order.
 * The order is total, so the o2m batch pagination never skips or repeats a row.
 */
function renderPerParent(
	statement: ReadStatement,
	pagination: ReadPagination | null,
	context: RenderContext,
): Knex.QueryBuilder {
	const { knex } = context;
	const { partition, keyColumn, skip, limit } = statement.perParent!;
	const { wrapper } = statement;

	const order: ReadOrder[] = [
		...(wrapper ? wrapper.order : statement.order),
		{ expr: { kind: 'ref', ref: keyColumn }, order: 'asc', as: null },
	];

	const numbered: ReadSelect[] = [
		{ kind: 'rowNumber', as: O2M_ROW, partition, order },
		{ kind: 'expr', expr: { kind: 'ref', ref: partition }, as: O2M_KEY },
	];

	// Select the columns by name so the row number and key above never reach the rows
	const columns = (wrapper ? wrapper.select : statement.select).map(({ as }) => as!);

	const inner: ReadStatement = wrapper
		? {
				...statement,
				order: [],
				perParent: null,
				wrapper: { ...wrapper, select: [...wrapper.select, ...numbered], order: [] },
			}
		: { ...statement, select: [...statement.select, ...numbered], order: [], perParent: null };

	const builder = knex
		.queryBuilder()
		.select(columns)
		.from(renderInto(knex.queryBuilder(), inner, null, context).as(O2M))
		.where(O2M_ROW, '>', skip)
		.andWhere(O2M_ROW, '<=', skip + limit);

	if (pagination) applyPagination(builder, pagination, context);

	// Clears the order MSSQL's offset adds
	builder.clear('order');

	return builder.orderBy([
		{ column: O2M_KEY, order: 'asc' },
		{ column: O2M_ROW, order: 'asc' },
	]);
}

/** Renders a statement into a builder: a new one, or the subquery builder Knex passes to a callback */
export function renderInto(
	builder: Knex.QueryBuilder,
	statement: ReadStatement,
	pagination: ReadPagination | null,
	context: RenderContext,
): Knex.QueryBuilder {
	const { source } = statement;

	builder.from(source.alias === source.collection ? source.collection : { [source.alias]: source.collection });

	for (const join of statement.joins) {
		renderJoin(builder, join, context);
	}

	if (pagination) applyPagination(builder, pagination, context);

	renderWhere(builder, statement.where, 'and', context);

	if (statement.group) renderGroup(builder, statement, context);

	renderSelects(builder, statement.select, context);

	if (statement.distinct) builder.distinct();

	if (statement.order.length > 0) {
		// Clears any order, such as the one MSSQL's offset adds
		builder.clear('order');

		if (statement.wrapper) {
			const [sql, bindings] = orderByRaw(statement.order, context);
			builder.orderByRaw(sql, bindings);
		} else {
			builder.orderBy(
				statement.order.map(({ expr, order }) => ({ column: renderExpr(expr, false, context) as any, order })),
			);
		}
	}

	if (statement.aggregate) {
		const { capabilities } = context.helpers;

		if (capabilities.supportsDeduplicationOfParameters() && !capabilities.supportsColumnPositionInGroupBy()) {
			withPreprocessBindings(context.knex, builder);
		}
	}

	if (!statement.wrapper) return builder;

	return renderWrapper(builder, statement, pagination, context);
}

/** Joins the inner query's row keys back to the source and selects the columns for them */
function renderWrapper(
	inner: Knex.QueryBuilder,
	{ source, wrapper }: ReadStatement,
	pagination: ReadPagination | null,
	context: RenderContext,
): Knex.QueryBuilder {
	const { knex } = context;
	const { on, select, order, firstRow } = wrapper!;
	const [{ left, right }] = on as [Extract<(typeof on)[number], { kind: 'columns' }>];

	const builder = knex
		.queryBuilder()
		.from(source.collection)
		.innerJoin(knex.raw('??', [inner.as('inner')]), `${left.table}.${left.column}`, `${right.table}.${right.column}`);

	renderSelects(builder, select, context);

	for (const entry of order) {
		builder.orderBy(renderExpr(entry.expr, false, context) as any, entry.order);
	}

	if (firstRow) {
		builder.where(`inner.${ROW_NUMBER}`, '=', 1);
		applyLimit(knex, builder, pagination?.limit);
	}

	return builder;
}

/** Applied before the sort, which replaces the order MSSQL's offset adds */
function applyPagination(builder: Knex.QueryBuilder, { limit, offset, page }: ReadPagination, { knex }: RenderContext) {
	applyLimit(knex, builder, limit);

	if (offset) applyOffset(knex, builder, offset);

	if (page && limit && limit !== -1) applyOffset(knex, builder, limit * (page - 1));
}

/** One call per select, in order, since the SQL text depends on it */
function renderSelects(builder: Knex.QueryBuilder, selects: ReadSelect[], context: RenderContext): void {
	const { knex } = context;

	for (const select of selects) {
		switch (select.kind) {
			case 'expr':
				builder.select(renderExpr(select.expr, select.as, context));
				break;

			case 'aggregate': {
				const method = select.method as 'count';

				if (Array.isArray(select.column)) {
					builder[method]({ [select.as!]: select.column.map(({ table, column }) => `${table}.${column}`) });
					break;
				}

				// Knex drops the alias of an aggregate over a raw expression
				if (select.column !== '*' && 'kind' in select.column) {
					const [name, distinct] = method.endsWith('Distinct')
						? [method.slice(0, -'Distinct'.length), 'distinct ']
						: [method, ''];

					const expr = renderExpr(select.column, false, context);

					builder.select(knex.raw(`${name}(${distinct}?) as ??`, [expr, select.as]));
					break;
				}

				const column = select.column === '*' ? '*' : `${select.column.table}.${select.column.column}`;

				if (select.as) builder[method](column, { as: select.as });
				else builder[method](column);

				break;
			}

			case 'countWhen':
				builder.select(knex.raw('COUNT(??) AS ??', [renderExpr(select.expr, false, context), select.as]));
				break;

			case 'innerFlag':
				builder.select(
					select.expr.kind === 'one'
						? knex.raw('CASE WHEN ??.?? > 0 THEN 1 END as ??', ['inner', select.flag, select.as])
						: knex.raw('CASE WHEN ??.?? > 0 THEN ?? END as ??', [
								'inner',
								select.flag,
								renderExpr(select.expr, false, context),
								select.as,
							]),
				);

				break;

			case 'rowNumber': {
				const [sql, bindings] = orderByRaw(select.order, context);

				builder.rowNumber(
					knex.ref(select.as).toQuery(),
					knex.raw(`partition by ?? order by ${sql}`, [
						`${select.partition.table}.${select.partition.column}`,
						...bindings,
					]),
				);

				break;
			}
		}
	}
}

/** Groups the inner query by row key, adding the sort columns the dialect needs */
function renderGroup(builder: Knex.QueryBuilder, { group, order }: ReadStatement, context: RenderContext): void {
	const by = group!.by.map((expr) => renderExpr(expr, false, context));

	if (group!.sortFields) {
		const sortRecords = order
			.filter(({ as }) => as !== null)
			.map(({ expr, order, as }) => ({ alias: as!, order, column: renderExpr(expr, false, context) }));

		context.helpers.schema.addInnerSortFieldsToGroupBy(by, sortRecords, group!.sortFields.relational);
	}

	builder.groupBy(by);
}

function orderByRaw(order: ReadOrder[], context: RenderContext): [string, Knex.Raw[]] {
	return [
		order.map((entry) => `?? ${entry.order}`).join(', '),
		order.map((entry) => renderExpr(entry.expr, false, context)),
	];
}
