import { InvalidQueryError } from '@directus/errors';
import type { Knex } from 'knex';
import type { Helpers } from '../../helpers/index.js';

export function castToNumber(value: any): any {
	if (Array.isArray(value)) {
		return value.map((val) => {
			const num = Number(val);
			if (Number.isNaN(num)) throw new InvalidQueryError({ reason: `Invalid numeric value` });
			return num;
		});
	}

	const num = Number(value);
	if (Number.isNaN(num)) throw new InvalidQueryError({ reason: `Invalid numeric value` });
	return num;
}

/**
 * A condition on an expression, for the plan operators with their case insensitive variants. Negation is a `not` entry
 * of its own, except `_nnull` and `_nempty`, which are always true or false. `key` names the column for the geometry
 * operators.
 */
export function applyOperatorToRaw(
	dbQuery: Knex.QueryBuilder,
	helpers: Helpers,
	raw: any,
	operator: string,
	compareValue: any,
	logical: 'and' | 'or',
	key?: string,
) {
	if (Array.isArray(compareValue)) {
		// A GraphQL list variable that isn't provided arrives as `[undefined]`
		compareValue = compareValue.filter((val) => val !== undefined);
	}

	switch (operator) {
		case '_null':
			dbQuery[logical].whereNull(raw);
			return;
		case '_nnull':
			dbQuery[logical].whereNotNull(raw);
			return;
		case '_empty':
			dbQuery[logical].where((query) => query.whereNull(raw).orWhere(raw, '=', ''));
			return;
		case '_nempty':
			dbQuery[logical].where((query) => query.whereNotNull(raw).andWhere(raw, '!=', ''));
			return;
		case '_eq':
			dbQuery[logical].where(raw, '=', compareValue);
			return;
		case '_ieq':
			// Case insensitivity only applies to strings, other values are compared like `_eq`
			if (typeof compareValue === 'string') {
				dbQuery[logical].whereRaw(`LOWER(??) = ?`, [raw, compareValue.toLowerCase()]);
			} else {
				dbQuery[logical].where(raw, '=', compareValue);
			}

			return;
		case '_contains':
			dbQuery[logical].where(raw, 'like', `%${compareValue}%`);
			return;
		case '_icontains':
			dbQuery[logical].whereRaw(`LOWER(??) LIKE ?`, [raw, `%${String(compareValue).toLowerCase()}%`]);
			return;
		case '_starts_with':
			dbQuery[logical].where(raw, 'like', `${compareValue}%`);
			return;
		case '_istarts_with':
			dbQuery[logical].whereRaw(`LOWER(??) LIKE ?`, [raw, `${String(compareValue).toLowerCase()}%`]);
			return;
		case '_ends_with':
			dbQuery[logical].where(raw, 'like', `%${compareValue}`);
			return;
		case '_iends_with':
			dbQuery[logical].whereRaw(`LOWER(??) LIKE ?`, [raw, `%${String(compareValue).toLowerCase()}`]);
			return;
		case '_gt':
			dbQuery[logical].where(raw, '>', compareValue);
			return;
		case '_gte':
			dbQuery[logical].where(raw, '>=', compareValue);
			return;
		case '_lt':
			dbQuery[logical].where(raw, '<', compareValue);
			return;
		case '_lte':
			dbQuery[logical].where(raw, '<=', compareValue);
			return;

		case '_in': {
			const value: unknown[] = typeof compareValue === 'string' ? compareValue.split(',') : compareValue;

			if (value.length === 0) {
				// Knex's whereIn(col, []) short-circuits to `1 = 0` before touching the column
				dbQuery[logical].whereIn(raw, []);
			} else {
				// `??` resolves the column's own bindings (e.g. a JSON path) before the values; whereIn() binds the other way
				const placeholders = value.map(() => '?').join(', ');
				dbQuery[logical].whereRaw(`?? in (${placeholders})`, [raw, ...value]);
			}

			return;
		}

		case '_between': {
			const value = typeof compareValue === 'string' ? compareValue.split(',') : compareValue;
			dbQuery[logical].whereBetween(raw, value);
			return;
		}

		case '_intersects':
			dbQuery[logical].whereRaw(helpers.st.intersects(key!, compareValue));
			return;
		case '_intersects_bbox':
			dbQuery[logical].whereRaw(helpers.st.intersects_bbox(key!, compareValue));
			return;
		default:
			throw new Error(`Unexpected filter operator "${operator}"`);
	}
}
