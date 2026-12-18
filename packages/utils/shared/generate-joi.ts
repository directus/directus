import type { FieldFilter } from '@directus/types';
import type { AnySchema, StringSchema as BaseStringSchema, DateSchema, NumberSchema } from 'joi';
import BaseJoi from 'joi';
import { escapeRegExp, merge } from 'lodash-es';

export interface StringSchema extends BaseStringSchema {
	contains(substring: string): this;
	icontains(substring: string): this;
	ncontains(substring: string): this;
	nicontains(substring: string): this;
	ieq(valid: string): this;
	nieq(invalid: string): this;
}

export const Joi: typeof BaseJoi = BaseJoi.extend({
	type: 'string',
	base: BaseJoi.string(),
	messages: {
		'string.contains': '{{#label}} must contain [{{#substring}}]',
		'string.icontains': '{{#label}} must contain case insensitive [{{#substring}}]',
		'string.ncontains': "{{#label}} can't contain [{{#substring}}]",
		'string.nicontains': "{{#label}} can't contain case insensitive [{{#substring}}]",
		'string.ieq': '{{#label}} must equal case insensitive [{{#valid}}]',
		'string.nieq': "{{#label}} can't equal case insensitive [{{#invalid}}]",
	},
	rules: {
		contains: {
			args: [
				{
					name: 'substring',
					ref: true,
					assert: (val) => typeof val === 'string',
					message: 'must be a string',
				},
			],
			method(substring) {
				return this.$_addRule({ name: 'contains', args: { substring } });
			},
			validate(value, helpers, { substring }) {
				if (value.includes(substring) === false) {
					return helpers.error('string.contains', { substring });
				}

				return value;
			},
		},
		icontains: {
			args: [
				{
					name: 'substring',
					ref: true,
					assert: (val) => typeof val === 'string',
					message: 'must be a string',
				},
			],
			method(substring) {
				return this.$_addRule({ name: 'icontains', args: { substring } });
			},
			validate(value: string, helpers, { substring }) {
				if (value.toLowerCase().includes(substring.toLowerCase()) === false) {
					return helpers.error('string.icontains', { substring });
				}

				return value;
			},
		},
		ncontains: {
			args: [
				{
					name: 'substring',
					ref: true,
					assert: (val) => typeof val === 'string',
					message: 'must be a string',
				},
			],
			method(substring) {
				return this.$_addRule({ name: 'ncontains', args: { substring } });
			},
			validate(value, helpers, { substring }) {
				if (value.includes(substring) === true) {
					return helpers.error('string.ncontains', { substring });
				}

				return value;
			},
		},
		nicontains: {
			args: [
				{
					name: 'substring',
					ref: true,
					assert: (val) => typeof val === 'string',
					message: 'must be a string',
				},
			],
			method(substring) {
				return this.$_addRule({ name: 'nicontains', args: { substring } });
			},
			validate(value: string, helpers, { substring }) {
				if (value.toLowerCase().includes(substring.toLowerCase()) === true) {
					return helpers.error('string.nicontains', { substring });
				}

				return value;
			},
		},
		ieq: {
			args: [
				{
					name: 'valid',
					ref: true,
					assert: (val) => typeof val === 'string',
					message: 'must be a string',
				},
			],
			method(valid) {
				return this.$_addRule({ name: 'ieq', args: { valid } });
			},
			validate(value: string, helpers, { valid }) {
				if (value.toLowerCase() !== valid.toLowerCase()) {
					return helpers.error('string.ieq', { valid });
				}

				return value;
			},
		},
		nieq: {
			args: [
				{
					name: 'invalid',
					ref: true,
					assert: (val) => typeof val === 'string',
					message: 'must be a string',
				},
			],
			method(invalid) {
				return this.$_addRule({ name: 'nieq', args: { invalid } });
			},
			validate(value: string, helpers, { invalid }) {
				if (value.toLowerCase() === invalid.toLowerCase()) {
					return helpers.error('string.nieq', { invalid });
				}

				return value;
			},
		},
	},
});

const NULL_MATCHING_OPERATORS = [
	'_ncontains',
	'_nicontains',
	'_nstarts_with',
	'_nistarts_with',
	'_nends_with',
	'_niends_with',
	'_nbetween',
];

export type JoiOptions = {
	requireAll?: boolean;
};

const defaults: JoiOptions = {
	requireAll: false,
};

/**
 * Generate a Joi schema from a field filter object. This does not support relations or logical operators (_and/_or).
 *
 * @param filter - Field filter object. Note: does not support _and/_or filters.
 * @param [options] - Options for the schema generation.
 * @returns Joi schema.
 */

export function generateJoi(filter: FieldFilter | null, options?: JoiOptions): AnySchema {
	filter = filter || {};

	options = merge({}, defaults, options);

	const schema: Record<string, AnySchema> = {};

	const key = Object.keys(filter)[0];

	if (!key) {
		throw new Error(`[generateJoi] Filter doesn't contain field key. Passed filter: ${JSON.stringify(filter)}`);
	}

	const value = Object.values(filter)[0];

	if (!value) {
		throw new Error(`[generateJoi] Filter doesn't contain filter rule. Passed filter: ${JSON.stringify(filter)}`);
	}

	if (Object.keys(value)[0]?.startsWith('_') === false) {
		schema[key] = generateJoi(value as FieldFilter, options);
	} else {
		const operator = Object.keys(value)[0];
		const compareValue = Object.values(value)[0];

		const getAnySchema = () => schema[key] ?? Joi.any();
		// `min(0)` lets empty strings reach the operator rules instead of failing with an unmapped `string.empty`
		const getStringSchema = () => (schema[key] ?? Joi.string().min(0)) as StringSchema;
		const getNumberSchema = () => (schema[key] ?? Joi.number()) as NumberSchema;
		const getDateSchema = () => (schema[key] ?? Joi.date()) as DateSchema;

		// Case insensitivity only applies to non-empty strings, other values are validated like `_eq` / `_neq`
		const canIgnoreCase = typeof compareValue === 'string' && compareValue !== '';

		if (operator === '_eq' || (operator === '_ieq' && !canIgnoreCase)) {
			let typecastedValue: string | number;

			if (typeof compareValue === 'number') {
				typecastedValue = String(compareValue);
			} else {
				typecastedValue = [null, '', true, false].includes(compareValue) ? NaN : Number(compareValue);
			}

			if (typeof typecastedValue === 'number' && isNaN(typecastedValue)) {
				schema[key] = getAnySchema().equal(compareValue);
			} else {
				schema[key] = getAnySchema().equal(compareValue, typecastedValue);
			}
		}

		if (operator === '_neq' || (operator === '_nieq' && !canIgnoreCase)) {
			let typecastedValue: string | number;

			if (typeof compareValue === 'number') {
				typecastedValue = String(compareValue);
			} else {
				typecastedValue = [null, '', true, false].includes(compareValue) ? NaN : Number(compareValue);
			}

			if (typeof typecastedValue === 'number' && isNaN(typecastedValue)) {
				schema[key] = getAnySchema().not(compareValue);
			} else {
				schema[key] = getAnySchema().not(compareValue, typecastedValue);
			}
		}

		if (operator === '_ieq' && canIgnoreCase) {
			schema[key] = getStringSchema().ieq(compareValue);
		}

		if (operator === '_nieq' && canIgnoreCase) {
			schema[key] = Joi.alternatives().conditional(Joi.string(), {
				then: getStringSchema().nieq(compareValue),
				otherwise: getAnySchema(),
			});
		}

		if (operator === '_contains') {
			if (compareValue === null || compareValue === undefined || typeof compareValue !== 'string') {
				schema[key] = Joi.any().equal(true);
			} else {
				schema[key] = Joi.alternatives().try(
					getStringSchema().contains(compareValue),
					Joi.array().items(getStringSchema().contains(compareValue).required(), Joi.any()),
				);
			}
		}

		if (operator === '_icontains') {
			if (compareValue === null || compareValue === undefined || typeof compareValue !== 'string') {
				schema[key] = Joi.any().equal(true);
			} else {
				schema[key] = Joi.alternatives().try(
					getStringSchema().icontains(compareValue),
					Joi.array().items(getStringSchema().icontains(compareValue).required(), Joi.any()),
				);
			}
		}

		if (operator === '_ncontains') {
			if (compareValue === null || compareValue === undefined || typeof compareValue !== 'string') {
				schema[key] = Joi.any().equal(true);
			} else {
				schema[key] = Joi.alternatives().try(
					getStringSchema().ncontains(compareValue),
					Joi.array().items(getStringSchema().contains(compareValue).forbidden()),
				);
			}
		}

		if (operator === '_nicontains') {
			if (compareValue === null || compareValue === undefined || typeof compareValue !== 'string') {
				schema[key] = Joi.any().equal(true);
			} else {
				schema[key] = Joi.alternatives().try(
					getStringSchema().nicontains(compareValue),
					Joi.array().items(getStringSchema().icontains(compareValue).forbidden()),
				);
			}
		}

		if (operator === '_starts_with') {
			if (compareValue === null || compareValue === undefined || typeof compareValue !== 'string') {
				schema[key] = Joi.any().equal(true);
			} else {
				schema[key] = getStringSchema().pattern(new RegExp(`^${escapeRegExp(compareValue)}.*`), {
					name: 'starts_with',
				});
			}
		}

		if (operator === '_nstarts_with') {
			if (compareValue === null || compareValue === undefined || typeof compareValue !== 'string') {
				schema[key] = Joi.any().equal(true);
			} else {
				schema[key] = getStringSchema().pattern(new RegExp(`^${escapeRegExp(compareValue)}.*`), {
					name: 'nstarts_with',
					invert: true,
				});
			}
		}

		if (operator === '_istarts_with') {
			if (compareValue === null || compareValue === undefined || typeof compareValue !== 'string') {
				schema[key] = Joi.any().equal(true);
			} else {
				schema[key] = getStringSchema().pattern(new RegExp(`^${escapeRegExp(compareValue)}.*`, 'i'), {
					name: 'istarts_with',
				});
			}
		}

		if (operator === '_nistarts_with') {
			if (compareValue === null || compareValue === undefined || typeof compareValue !== 'string') {
				schema[key] = Joi.any().equal(true);
			} else {
				schema[key] = getStringSchema().pattern(new RegExp(`^${escapeRegExp(compareValue)}.*`, 'i'), {
					name: 'nistarts_with',
					invert: true,
				});
			}
		}

		if (operator === '_ends_with') {
			if (compareValue === null || compareValue === undefined || typeof compareValue !== 'string') {
				schema[key] = Joi.any().equal(true);
			} else {
				schema[key] = getStringSchema().pattern(new RegExp(`${escapeRegExp(compareValue)}$`), {
					name: 'ends_with',
				});
			}
		}

		if (operator === '_nends_with') {
			if (compareValue === null || compareValue === undefined || typeof compareValue !== 'string') {
				schema[key] = Joi.any().equal(true);
			} else {
				schema[key] = getStringSchema().pattern(new RegExp(`${escapeRegExp(compareValue)}$`), {
					name: 'nends_with',
					invert: true,
				});
			}
		}

		if (operator === '_iends_with') {
			if (compareValue === null || compareValue === undefined || typeof compareValue !== 'string') {
				schema[key] = Joi.any().equal(true);
			} else {
				schema[key] = getStringSchema().pattern(new RegExp(`${escapeRegExp(compareValue)}$`, 'i'), {
					name: 'iends_with',
				});
			}
		}

		if (operator === '_niends_with') {
			if (compareValue === null || compareValue === undefined || typeof compareValue !== 'string') {
				schema[key] = Joi.any().equal(true);
			} else {
				schema[key] = getStringSchema().pattern(new RegExp(`${escapeRegExp(compareValue)}$`, 'i'), {
					name: 'niends_with',
					invert: true,
				});
			}
		}

		if (operator === '_in') {
			schema[key] = getAnySchema().equal(...(compareValue as (string | number)[]));
		}

		if (operator === '_nin') {
			schema[key] = getAnySchema().not(...(compareValue as (string | number)[]));
		}

		if (operator === '_gt') {
			const isDate = compareValue instanceof Date || Number.isNaN(Number(compareValue));

			schema[key] = isDate
				? getDateSchema().greater(compareValue as string | Date)
				: getNumberSchema().greater(Number(compareValue));
		}

		if (operator === '_gte') {
			const isDate = compareValue instanceof Date || Number.isNaN(Number(compareValue));

			schema[key] = isDate
				? getDateSchema().min(compareValue as string | Date)
				: getNumberSchema().min(Number(compareValue));
		}

		if (operator === '_lt') {
			const isDate = compareValue instanceof Date || Number.isNaN(Number(compareValue));

			schema[key] = isDate
				? getDateSchema().less(compareValue as string | Date)
				: getNumberSchema().less(Number(compareValue));
		}

		if (operator === '_lte') {
			const isDate = compareValue instanceof Date || Number.isNaN(Number(compareValue));

			schema[key] = isDate
				? getDateSchema().max(compareValue as string | Date)
				: getNumberSchema().max(Number(compareValue));
		}

		// `false` flips these, and empty means `null` or `''`, as in SQL
		const flipped = compareValue === false;

		if (operator === '_null') {
			schema[key] = flipped ? getAnySchema().invalid(null) : getAnySchema().valid(null);
		}

		if (operator === '_nnull') {
			schema[key] = flipped ? getAnySchema().valid(null) : getAnySchema().invalid(null);
		}

		if (operator === '_empty') {
			schema[key] = flipped ? getAnySchema().invalid(null, '') : getAnySchema().valid(null, '');
		}

		if (operator === '_nempty') {
			schema[key] = flipped ? getAnySchema().valid(null, '') : getAnySchema().invalid(null, '');
		}

		if (operator === '_between') {
			if (
				(compareValue as any).every((value: any) => {
					const val = Number(value instanceof Date ? NaN : value);
					return !Number.isNaN(val) && Math.abs(val) <= Number.MAX_SAFE_INTEGER;
				})
			) {
				const values = compareValue as [number, number];
				schema[key] = getNumberSchema().min(Number(values[0])).max(Number(values[1]));
			} else {
				const values = compareValue as [string, string];
				schema[key] = getDateSchema().min(values[0]).max(values[1]);
			}
		}

		if (operator === '_nbetween') {
			if (
				(compareValue as any).every((value: any) => {
					const val = Number(value instanceof Date ? NaN : value);
					return !Number.isNaN(val) && Math.abs(val) <= Number.MAX_SAFE_INTEGER;
				})
			) {
				const values = compareValue as [number, number];

				schema[key] = Joi.alternatives().try(
					getNumberSchema().less(Number(values[0])),
					getNumberSchema().greater(Number(values[1])),
				);
			} else {
				const values = compareValue as [string, string];
				schema[key] = Joi.alternatives().try(getDateSchema().less(values[0]), getDateSchema().greater(values[1]));
			}
		}

		if (operator === '_submitted') {
			schema[key] = getAnySchema().required();
		}

		if (operator === '_regex') {
			if (compareValue === null || compareValue === undefined) {
				schema[key] = Joi.any().equal(true);
			} else {
				const wrapped =
					typeof compareValue === 'string' ? compareValue.startsWith('/') && compareValue.endsWith('/') : false;

				schema[key] = getStringSchema().regex(new RegExp(wrapped ? (compareValue as any).slice(1, -1) : compareValue));
			}
		}
	}

	schema[key] = schema[key] ?? Joi.any();

	// A negated operator matches every value its positive form doesn't, `null` included, as in SQL
	if (NULL_MATCHING_OPERATORS.includes(Object.keys(value)[0]!) && Object.values(value)[0] != null) {
		schema[key] = schema[key]!.allow(null);
	}

	if (options.requireAll) {
		schema[key] = schema[key]!.required();
	}

	return Joi.object(schema).unknown();
}
