import { InvalidQueryError } from '@directus/errors';
import type { FieldOverview } from '@directus/types';
import type { Knex } from 'knex';
import { parseJsonPath } from '../../helpers/fn/json/parse-function.js';
import type { Helpers } from '../../helpers/index.js';
import { getFunctions, getHelpers } from '../../helpers/index.js';
import { getOperation } from './get-operation.js';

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
 * A `_json` filter: each path's extracted value against its operator, in one group
 */
export function applyJsonOperator(
	knex: Knex,
	dbQuery: Knex.QueryBuilder,
	table: string,
	field: Pick<FieldOverview, 'field' | 'type' | 'dbType'>,
	compareValue: any,
	logical: 'and' | 'or',
) {
	const helpers = getHelpers(knex);

	const entries = Object.entries(compareValue as Record<string, unknown>);
	if (!entries.length) return;

	const applyJsonConditions = (
		group: Knex.QueryBuilder,
		filterObj: Record<string, unknown>,
		innerLogical: 'and' | 'or',
	) => {
		for (const [jsonPath, innerFilter] of Object.entries(filterObj)) {
			if (jsonPath === '_or' || jsonPath === '_and') {
				const subLogical = jsonPath === '_or' ? 'or' : 'and';

				group[innerLogical].where((subGroup: Knex.QueryBuilder) => {
					for (const subFilter of innerFilter as Record<string, unknown>[]) {
						applyJsonConditions(subGroup, subFilter, subLogical);
					}
				});

				continue;
			}

			const normalizedPath = parseJsonPath(jsonPath);

			const innerValue = (innerFilter as Record<string, unknown>)[Object.keys(innerFilter as object)[0]!];

			const castNumeric =
				typeof innerValue === 'number' ||
				(Array.isArray(innerValue) && innerValue.length > 0 && typeof innerValue[0] === 'number');

			const jsonExtractionRaw = getFunctions(knex).json(table, field.field, {
				type: field.type,
				dbType: field.dbType,
				jsonPath: normalizedPath,
				jsonReturnType: castNumeric ? 'numeric' : 'text',
			});

			const innerOp = getOperation(Object.keys(innerFilter as object)[0]!, Object.values(innerFilter as object)[0]);

			if (!innerOp) continue;

			applyOperatorToRaw(group, helpers, jsonExtractionRaw, innerOp.operator, innerOp.value, innerLogical);
		}
	};

	dbQuery[logical].where((group) => {
		applyJsonConditions(group, compareValue as Record<string, unknown>, 'and');
	});
}

export function applyOperatorToRaw(
	dbQuery: Knex.QueryBuilder,
	helpers: Helpers,
	raw: any,
	operator: string,
	compareValue: any,
	logical: 'and' | 'or',
	key?: string,
) {
	// These operators don't rely on a value, and can thus be used without one (eg `?filter[field][_null]`)
	if (
		(operator === '_null' && compareValue !== false) ||
		(operator === '_nnull' && compareValue === false) ||
		(operator === '_eq' && compareValue === null) ||
		(operator === '_ieq' && compareValue === null)
	) {
		dbQuery[logical].whereNull(raw);
		return;
	}

	if (
		(operator === '_nnull' && compareValue !== false) ||
		(operator === '_null' && compareValue === false) ||
		(operator === '_neq' && compareValue === null) ||
		(operator === '_nieq' && compareValue === null)
	) {
		dbQuery[logical].whereNotNull(raw);
		return;
	}

	if ((operator === '_empty' && compareValue !== false) || (operator === '_nempty' && compareValue === false)) {
		dbQuery[logical].andWhere((query) => {
			query.whereNull(raw).orWhere(raw, '=', '');
		});

		return;
	}

	if ((operator === '_nempty' && compareValue !== false) || (operator === '_empty' && compareValue === false)) {
		dbQuery[logical].andWhere((query) => {
			query.whereNotNull(raw).andWhere(raw, '!=', '');
		});

		return;
	}

	// The following fields however, require a value to be run. If no value is passed, we
	// ignore them. This allows easier use in GraphQL, where you wouldn't be able to
	// conditionally build out your filter structure (#4471)
	if (compareValue === undefined) return;

	if (Array.isArray(compareValue)) {
		// Tip: when using a `[Type]` type in GraphQL, but don't provide the variable, it'll be
		// reported as [undefined].
		// We need to remove any undefined values, as they are useless
		compareValue = compareValue.filter((val) => val !== undefined);
	}

	if (operator === '_eq') {
		dbQuery[logical].where(raw, '=', compareValue);
	}

	if (operator === '_neq') {
		dbQuery[logical].whereNot(raw, compareValue);
	}

	// Case insensitivity only applies to strings, other values are compared like `_eq` / `_neq`
	if (operator === '_ieq') {
		if (typeof compareValue === 'string') {
			dbQuery[logical].whereRaw(`LOWER(??) = ?`, [raw, compareValue.toLowerCase()]);
		} else {
			dbQuery[logical].where(raw, '=', compareValue);
		}
	}

	if (operator === '_nieq') {
		if (typeof compareValue === 'string') {
			dbQuery[logical].whereRaw(`LOWER(??) <> ?`, [raw, compareValue.toLowerCase()]);
		} else {
			dbQuery[logical].whereNot(raw, compareValue);
		}
	}

	if (operator === '_contains') {
		dbQuery[logical].where(raw, 'like', `%${compareValue}%`);
	}

	if (operator === '_ncontains') {
		dbQuery[logical].whereNot(raw, 'like', `%${compareValue}%`);
	}

	if (operator === '_icontains') {
		dbQuery[logical].whereRaw(`LOWER(??) LIKE ?`, [raw, `%${compareValue.toLowerCase()}%`]);
	}

	if (operator === '_nicontains') {
		dbQuery[logical].whereRaw(`LOWER(??) NOT LIKE ?`, [raw, `%${String(compareValue).toLowerCase()}%`]);
	}

	if (operator === '_starts_with') {
		dbQuery[logical].where(raw, 'like', `${compareValue}%`);
	}

	if (operator === '_nstarts_with') {
		dbQuery[logical].whereNot(raw, 'like', `${compareValue}%`);
	}

	if (operator === '_istarts_with') {
		dbQuery[logical].whereRaw(`LOWER(??) LIKE ?`, [raw, `${compareValue.toLowerCase()}%`]);
	}

	if (operator === '_nistarts_with') {
		dbQuery[logical].whereRaw(`LOWER(??) NOT LIKE ?`, [raw, `${compareValue.toLowerCase()}%`]);
	}

	if (operator === '_ends_with') {
		dbQuery[logical].where(raw, 'like', `%${compareValue}`);
	}

	if (operator === '_nends_with') {
		dbQuery[logical].whereNot(raw, 'like', `%${compareValue}`);
	}

	if (operator === '_iends_with') {
		dbQuery[logical].whereRaw(`LOWER(??) LIKE ?`, [raw, `%${compareValue.toLowerCase()}`]);
	}

	if (operator === '_niends_with') {
		dbQuery[logical].whereRaw(`LOWER(??) NOT LIKE ?`, [raw, `%${compareValue.toLowerCase()}`]);
	}

	if (operator === '_gt') {
		dbQuery[logical].where(raw, '>', compareValue);
	}

	if (operator === '_gte') {
		dbQuery[logical].where(raw, '>=', compareValue);
	}

	if (operator === '_lt') {
		dbQuery[logical].where(raw, '<', compareValue);
	}

	if (operator === '_lte') {
		dbQuery[logical].where(raw, '<=', compareValue);
	}

	if (operator === '_in') {
		let value = compareValue;
		if (typeof value === 'string') value = value.split(',');

		if ((value as any[]).length === 0) {
			// Knex's whereIn(col, []) short-circuits to `1 = 0` before touching the column,
			// so passing the Raw here is safe and preserves that behaviour.
			dbQuery[logical].whereIn(raw, []);
		} else {
			// Use whereRaw with ?? to avoid a Knex binding-order bug: whereIn() evaluates
			// the value list before the column expression, so when the column is a Raw with
			// its own bindings (e.g. a JSON path extraction), the bindings end up in the
			// wrong positions. Using ?? ensures column bindings are resolved first.
			const placeholders = (value as any[]).map(() => '?').join(', ');
			dbQuery[logical].whereRaw(`?? in (${placeholders})`, [raw, ...(value as any[])]);
		}
	}

	if (operator === '_nin') {
		let value = compareValue;
		if (typeof value === 'string') value = value.split(',');

		if ((value as any[]).length === 0) {
			// Same reasoning as _in above — Knex short-circuits to `1 = 1` for empty NOT IN.
			dbQuery[logical].whereNotIn(raw, []);
		} else {
			// Same Knex binding-order workaround as _in above.
			const placeholders = (value as any[]).map(() => '?').join(', ');
			dbQuery[logical].whereRaw(`?? not in (${placeholders})`, [raw, ...(value as any[])]);
		}
	}

	if (operator === '_between') {
		let value = compareValue;
		if (typeof value === 'string') value = value.split(',');

		if (value.length !== 2) return;

		dbQuery[logical].whereBetween(raw, value);
	}

	if (operator === '_nbetween') {
		let value = compareValue;
		if (typeof value === 'string') value = value.split(',');

		if (value.length !== 2) return;

		dbQuery[logical].whereNotBetween(raw, value);
	}

	if (operator == '_intersects') {
		dbQuery[logical].whereRaw(helpers.st.intersects(key!, compareValue));
	}

	if (operator == '_nintersects') {
		dbQuery[logical].whereRaw(helpers.st.nintersects(key!, compareValue));
	}

	if (operator == '_intersects_bbox') {
		dbQuery[logical].whereRaw(helpers.st.intersects_bbox(key!, compareValue));
	}

	if (operator == '_nintersects_bbox') {
		dbQuery[logical].whereRaw(helpers.st.nintersects_bbox(key!, compareValue));
	}
}
