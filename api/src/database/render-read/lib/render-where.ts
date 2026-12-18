import type { FieldOverview, NumericType } from '@directus/types';
import { parseNumericString } from '@directus/utils';
import type { Knex } from 'knex';
import type { ReadJoin, ReadRef } from '../../plan-read/lib/join-scope.js';
import type { ReadExpr } from '../../plan-read/lib/plan-expr.js';
import type { ReadWhere, ReadWhereEntry } from '../../plan-read/lib/plan-where.js';
import { renderInto } from '../render-statement.js';
import { applyOperatorToRaw, castToNumber } from './operator.js';
import { type RenderContext, renderExpr } from './render-expr.js';

const DATE_TYPES = ['date', 'dateTime', 'time', 'timestamp'];
const NUMBER_TYPES = ['integer', 'float', 'decimal'];

type NumericField = FieldOverview & { type: NumericType };

/** Operators that read no value */
const VALUELESS_OPERATORS = ['_null', '_nnull', '_empty', '_nempty'];

/** Operators that read the column by name rather than as an expression */
const NAMED_COLUMN_OPERATORS = ['_intersects', '_intersects_bbox'];

export function renderJoin(builder: Knex.QueryBuilder, { source, on }: ReadJoin, context: RenderContext): void {
	const table = { [source.alias]: source.collection };
	const first = on[0]!;

	if (on.length === 1 && first.kind === 'columns' && first.cast === null) {
		builder.leftJoin(table, ref(first.left), ref(first.right));
		return;
	}

	builder.leftJoin(table, (clause) => {
		on.forEach((condition, index) => {
			if (condition.kind === 'value') {
				clause[index === 0 ? 'onVal' : 'andOnVal'](ref(condition.column), '=', condition.value);
				return;
			}

			if (condition.kind === 'readable') {
				const keys = renderInto(context.knex.queryBuilder(), condition.statement, null, context);
				// Knex renders a builder as a subquery, though its types only take values or a raw
				clause[index === 0 ? 'onIn' : 'andOnIn'](ref(condition.key), keys as unknown as Knex.Raw);
				return;
			}

			const method = index === 0 ? 'on' : 'andOn';
			const cast = context.helpers.schema.castA2oPrimaryKey();

			if (condition.cast === 'both') {
				clause[method](context.knex.raw(`${cast} = ${cast}`, [ref(condition.left), ref(condition.right)]));
				return;
			}

			const right = condition.cast ? context.knex.raw(cast, [ref(condition.right)]) : ref(condition.right);

			clause[method](ref(condition.left), '=', right);
		});
	});
}

/** Adds the entries of a where tree, each joined with `logical` */
export function renderWhere(
	builder: Knex.QueryBuilder,
	where: ReadWhere,
	logical: 'and' | 'or',
	context: RenderContext,
): void {
	for (const entry of where) {
		renderEntry(builder, entry, logical, context);
	}
}

function renderEntry(
	builder: Knex.QueryBuilder,
	entry: ReadWhereEntry,
	logical: 'and' | 'or',
	context: RenderContext,
): void {
	switch (entry.kind) {
		case 'logical':
			builder[logical].where((group) => {
				for (const subFilter of entry.filters) {
					renderWhere(group, subFilter, entry.operator === '_and' ? 'and' : 'or', context);
				}
			});

			return;
		case 'conditional':
			renderCondition(builder, entry, logical, context);
			return;

		case 'relational':
			renderRelatedKeys(builder, entry, logical, context);
			return;

		case 'not':
			renderNot(builder, entry, logical, context);
			return;

		case 'search':
			renderSearch(builder, entry, logical, context);
			return;

		case 'keys':
			renderKeys(builder, entry, logical, context);
			return;

		case 'link': {
			const { knex } = context;
			const { left, right } = entry;

			builder[logical].where(
				knex.raw('??.??', [left.table, left.column]),
				'=',
				knex.raw('??.??', [right.table, right.column]),
			);

			return;
		}
	}
}

/** The parent keys as an `_in` on the link column, cast to its type */
function renderKeys(
	builder: Knex.QueryBuilder,
	{ slot, expr }: Extract<ReadWhereEntry, { kind: 'keys' }>,
	logical: 'and' | 'or',
	context: RenderContext,
): void {
	let values: unknown[] = context.keys[slot] ?? [];

	if (expr.kind === 'column') {
		if (NUMBER_TYPES.includes(expr.field.type)) values = castToNumber(values);
		if (DATE_TYPES.includes(expr.field.type))
			values = values.map((value) => context.helpers.date.parse(value as string));
	}

	const key = expr.kind === 'column' ? `${expr.table}.${expr.field.field}` : undefined;
	applyOperatorToRaw(builder, context.helpers, renderExpr(expr, false, context), '_in', values, logical, key);
}

/** A search matches when any field matches under its rules, and matches nothing when no field can */
function renderSearch(
	builder: Knex.QueryBuilder,
	{ query, fields }: Extract<ReadWhereEntry, { kind: 'search' }>,
	logical: 'and' | 'or',
	context: RenderContext,
): void {
	builder[logical].where((group) => {
		let matched = false;

		for (const { expr, when } of fields) {
			const { table, field: info } = expr as Extract<ReadExpr, { kind: 'column' }>;
			const type = searchType(info, query, context);

			if (type === null) continue;

			matched = true;

			if (when) {
				group.orWhere((sub) => {
					renderSearchCondition(sub, table, info.field, type, query, 'and', context);
					renderWhere(sub, when, 'and', context);
				});
			} else {
				renderSearchCondition(group, table, info.field, type, query, 'or', context);
			}
		}

		if (!matched) group.orWhereRaw('1 = 0');
	});
}

/** The build kept only fields the query can match, but whether a number fits the column depends on the dialect */
function searchType(info: FieldOverview, query: string, context: RenderContext): 'string' | 'numeric' | 'uuid' | null {
	if (info.type === 'string' || info.type === 'text') return 'string';
	if (info.type === 'uuid') return 'uuid';

	const number = parseNumericString(query);
	return number !== null && context.helpers.number.isNumberValid(number, info as NumericField) ? 'numeric' : null;
}

function renderSearchCondition(
	builder: Knex.QueryBuilder,
	table: string,
	field: string,
	type: 'string' | 'numeric' | 'uuid',
	query: string,
	logical: 'and' | 'or',
	context: RenderContext,
): void {
	switch (type) {
		case 'string':
			builder[logical].whereRaw('LOWER(??) LIKE ?', [`${table}.${field}`, `%${query.toLowerCase()}%`]);
			return;
		case 'numeric':
			context.helpers.number.addSearchCondition(builder, table, field, parseNumericString(query)!, logical);
			return;
		case 'uuid':
			builder[logical].where({ [`${table}.${field}`]: query });
			return;
	}
}

/** Wraps the expression in `CASE WHEN <where> THEN … END`, or returns it as is when the where adds no condition */
export function renderWhen(
	{ expr, where }: Extract<ReadExpr, { kind: 'when' }>,
	as: string | false,
	context: RenderContext,
): Knex.Raw {
	const { knex } = context;
	const column = renderExpr(expr, false, context);
	const caseQuery = knex.queryBuilder();

	renderWhere(caseQuery, where, 'and', context);

	const compiler = knex.client.queryCompiler(caseQuery);

	if (!compiler.grouped.where) return column;

	const sqlParts: string[] = [];

	for (const statement of compiler.grouped.where) {
		const value = compiler[statement.type](statement);

		if (value) {
			if (sqlParts.length > 0) sqlParts.push(statement.bool);
			sqlParts.push(value);
		}
	}

	const sql = sqlParts.length > 0 ? sqlParts.join(' ') : '1';
	const bindings = [...caseQuery.toSQL().bindings, column];

	if (!as) return knex.raw(`(CASE WHEN ${sql} THEN ?? END)`, bindings);

	return knex.raw(`(CASE WHEN ${sql} THEN ?? END) AS ??`, [...bindings, as]);
}

/** `_some`: whether the key is among the related keys */
function renderRelatedKeys(
	builder: Knex.QueryBuilder,
	entry: Extract<ReadWhereEntry, { kind: 'relational' }>,
	logical: 'and' | 'or',
	context: RenderContext,
): void {
	const key = renderExpr(entry.key, false, context);

	const relatedKeys = (subquery: Knex.QueryBuilder) => {
		renderInto(subquery, entry.statement, null, context);
	};

	builder[logical].whereIn(key as unknown as string, relatedKeys);
}

/** `NOT (<filter>) OR <nullable> IS NULL`, so rows where the compared value is `NULL` match too */
function renderNot(
	builder: Knex.QueryBuilder,
	{ filter, nullable }: Extract<ReadWhereEntry, { kind: 'not' }>,
	logical: 'and' | 'or',
	context: RenderContext,
): void {
	builder[logical].where((group) => {
		group.whereNot((negated) => renderEntry(negated, filter, 'and', context));

		if (nullable) group.orWhereNull(renderExpr(nullable, false, context) as unknown as string);
	});
}

/**
 * A condition on the column, typed by the expression. The build has already cast numeric values. A guarded column is
 * compared as `CASE WHEN <guards> THEN <column> END`, but an operator that reads the column by name, or a `_json` path,
 * ANDs its guards instead, which only differs for a `_json` path tested for null.
 */
function renderCondition(
	builder: Knex.QueryBuilder,
	entry: Extract<ReadWhereEntry, { kind: 'conditional' }>,
	logical: 'and' | 'or',
	context: RenderContext,
): void {
	const { expr, operator, value } = entry;

	const isJsonPath = expr.kind === 'when' && expr.expr.kind === 'column' && expr.expr.fn?.kind === 'json';

	if (expr.kind === 'when' && (NAMED_COLUMN_OPERATORS.includes(operator) || isJsonPath)) {
		builder[logical].where((group) => {
			renderWhere(group, expr.where, 'and', context);
			renderCondition(group, { ...entry, expr: expr.expr }, 'and', context);
		});

		return;
	}

	const column = expr.kind === 'when' ? expr.expr : expr;

	if (column.kind === 'ref' || column.kind === 'count') {
		applyOperatorToRaw(builder, context.helpers, renderExpr(expr, false, context), operator, value, logical);
		return;
	}

	if (column.kind !== 'column') throw new Error(`Can't filter on a ${column.kind} expression`);

	const raw = renderExpr(expr, false, context);
	let compareValue = value;

	if (!VALUELESS_OPERATORS.includes(operator) && !column.fn && DATE_TYPES.includes(column.field.type)) {
		compareValue = Array.isArray(value)
			? value.map((entry) => context.helpers.date.parse(entry))
			: context.helpers.date.parse(value as string);
	}

	applyOperatorToRaw(
		builder,
		context.helpers,
		raw,
		operator,
		compareValue,
		logical,
		`${column.table}.${column.field.field}`,
	);
}

function ref({ table, column }: ReadRef): string {
	return `${table}.${column}`;
}
