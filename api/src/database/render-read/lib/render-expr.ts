import type { SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import type { FnHelper } from '../../helpers/fn/types.js';
import { getFunctions, getHelpers, type Helpers } from '../../helpers/index.js';
import type { ReadExpr } from '../../plan-read/lib/plan-expr.js';
import { renderInto } from '../render-statement.js';
import { renderWhen } from './render-where.js';

export interface RenderContext {
	knex: Knex;
	schema: SchemaOverview;
	helpers: Helpers;
	fn: FnHelper;
	/** The statement's parent keys, by slot */
	keys: unknown[][];
}

export function createRenderContext(
	{ knex, schema }: { knex: Knex; schema: SchemaOverview },
	keys: unknown[][],
): RenderContext {
	return { knex, schema, helpers: getHelpers(knex), fn: getFunctions(knex), keys };
}

/** Renders an expression as SQL; `as` adds an alias */
export function renderExpr(expr: ReadExpr, as: string | false, context: RenderContext): Knex.Raw {
	const { knex } = context;

	switch (expr.kind) {
		case 'geometry':
			return context.helpers.st.asText(expr.table, expr.field.field, as);

		case 'ref': {
			const ref = knex.ref(`${expr.ref.table}.${expr.ref.column}`);
			return as && as !== expr.ref.column ? ref.as(as) : ref;
		}

		case 'castKey': {
			const cast = context.helpers.schema.castA2oPrimaryKey();
			const column = `${expr.ref.table}.${expr.ref.column}`;

			return as ? knex.raw(`${cast} AS ??`, [column, as]) : knex.raw(cast, [column]);
		}

		case 'name':
			return knex.ref(expr.name);

		case 'one':
			return as ? knex.raw('1 as ??', [as]) : knex.raw(1);

		case 'position':
			return context.helpers.capabilities.supportsColumnPositionInGroupBy()
				? knex.raw(expr.position)
				: renderExpr(expr.expr, as, context);

		case 'when':
			return renderWhen(expr, as, context);

		case 'count': {
			const { sql, bindings } = renderInto(knex.queryBuilder(), expr.statement, null, context).toSQL();
			const result = knex.raw(`(${sql})`, bindings);

			return as ? knex.raw(result + ' AS ??', [as]) : result;
		}

		case 'column': {
			const { table, field: info, fn } = expr;

			if (fn) {
				const jsonReturnType = expr.jsonReturnType ?? (fn.kind === 'json' ? fn.returnType : undefined);

				const result = context.fn[fn.kind === 'json' ? 'json' : (fn.name as 'year')](table, info.field, {
					type: info.type,
					dbType: info.dbType,
					jsonPath: fn.kind === 'json' ? fn.path : undefined,
					...(jsonReturnType && { jsonReturnType }),
				});

				// Concatenating inlines the expression's bindings
				return as ? knex.raw(result + ' AS ??', [as]) : result;
			}

			const ref = knex.ref(`${table}.${info.field}`);
			return as && as !== info.field ? ref.as(as) : ref;
		}
	}
}
