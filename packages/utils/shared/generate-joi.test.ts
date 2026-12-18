import type { FieldFilter } from '@directus/types';
import { escapeRegExp } from 'lodash-es';
import { describe, expect, it } from 'vitest';
import type { JoiOptions, StringSchema } from './generate-joi.js';
import { generateJoi, Joi } from './generate-joi.js';

describe(`generateJoi`, () => {
	const date = new Date(1632431505992);
	const compareDate = new Date(1632431605992);

	it(`returns an error when no key is passed`, () => {
		const mockFieldFilter = {} as FieldFilter;
		const mockError = `[generateJoi] Filter doesn't contain field key. Passed filter: {}`;

		expect(() => {
			generateJoi(mockFieldFilter);
		}).toThrowError(mockError);
	});

	it(`returns an error when no filter rule is passed`, () => {
		const mockFieldFilter = { field: { eq: undefined } } as unknown as FieldFilter;
		const mockError = `[generateJoi] Filter doesn't contain filter rule. Passed filter: {}`;

		expect(() => {
			generateJoi(mockFieldFilter);
		}).toThrowError(mockError);
	});

	it(`returns an recursively goes through nested filters`, () => {
		const mockFieldFilter = { field: { eq: { _eq: 'field' } } } as unknown as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.object({ eq: Joi.any().equal('field') }).unknown(),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema with an option of "requireAll" true`, () => {
		const mockFieldFilter = { field: { _eq: 'field' } } as FieldFilter;
		const mockOptions = { requireAll: true } as JoiOptions;

		const mockSchema = Joi.object({
			field: Joi.any().equal('field').required(),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter, mockOptions).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _eq match`, () => {
		const mockFieldFilter = { field: { _eq: 'field' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal('field'),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a _neq match`, () => {
		const mockFieldFilter = { field: { _neq: 'field' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().not('field'),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an integer _eq match`, () => {
		const mockFieldFilter = { field: { _eq: 123 } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(123, '123'),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an integer _neq match`, () => {
		const mockFieldFilter = { field: { _neq: 123 } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().not(123, '123'),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a string containing an integer _eq match`, () => {
		const mockFieldFilter = { field: { _eq: '123' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal('123', 123),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a string containing an integer _neq match`, () => {
		const mockFieldFilter = { field: { _neq: '123' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().not('123', 123),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a float _eq match`, () => {
		const mockFieldFilter = { field: { _eq: '123.456' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal('123.456', 123.456),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a float _neq match`, () => {
		const mockFieldFilter = { field: { _neq: '123.456' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().not('123.456', 123.456),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a null _eq match`, () => {
		const mockFieldFilter = { field: { _eq: null } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(null),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a null _neq match`, () => {
		const mockFieldFilter = { field: { _neq: null } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().not(null),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an empty string _eq match`, () => {
		const mockFieldFilter = { field: { _eq: '' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(''),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an empty string _neq match`, () => {
		const mockFieldFilter = { field: { _neq: '' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().not(''),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a true _eq match`, () => {
		const mockFieldFilter = { field: { _eq: true } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(true),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a true _neq match`, () => {
		const mockFieldFilter = { field: { _neq: true } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().not(true),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a false _eq match`, () => {
		const mockFieldFilter = { field: { _eq: false } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(false),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a false _neq match`, () => {
		const mockFieldFilter = { field: { _neq: false } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().not(false),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns a value if the substring is included in the value`, () => {
		expect(() => {
			Joi.assert('testfield', (Joi.string() as StringSchema).contains('field'));
		}).toEqual(expect.any(Function));
	});

	it(`returns a value if the substring is not contained in the value`, () => {
		expect(() => {
			Joi.assert('testfield', (Joi.string() as StringSchema).contains('field'));
		}).toEqual(expect.any(Function));
	});

	it(`returns an error if the substring is included in the value`, () => {
		expect(() => {
			Joi.assert('field', (Joi.string() as StringSchema).ncontains('field'));
			// eslint-disable-next-line no-useless-escape
		}).toThrowError(`\"value\" can't contain [field]`);
	});

	it(`returns an error if the substring is not contained in the value`, () => {
		expect(() => {
			Joi.assert('test', (Joi.string() as StringSchema).contains('field'));
			// eslint-disable-next-line no-useless-escape
		}).toThrowError(`\"value\" must contain [field`);
	});

	it.each([
		['_ieq', 'Field', 'FIELD', 'field-x'],
		['_nieq', 'Field', 'other', 'FIELD'],
		['_nicontains', 'Field', 'other', 'my-FIELD'],
	])(`validates a %s match case insensitively`, (operator, compareValue, valid, invalid) => {
		const schema = generateJoi({ field: { [operator]: compareValue } } as FieldFilter);

		expect(schema.validate({ field: valid }).error).toBeUndefined();
		expect(schema.validate({ field: invalid }).error).toBeDefined();
	});

	it.each([
		['_ieq', null, null, 'field'],
		['_ieq', '', '', 'field'],
		['_ieq', 5, 5, 6],
		['_ieq', true, true, false],
		['_nieq', null, 'field', null],
		['_nieq', '', 'field', ''],
		['_nieq', 5, 6, 5],
		['_nieq', true, false, true],
		['_nieq', 'Field', null, 'FIELD'],
		['_nieq', 'Field', '', 'field'],
		['_nieq', 'Field', 5, 'field'],
	])(`validates a %s match with %o like its case sensitive counterpart`, (operator, compareValue, valid, invalid) => {
		const schema = generateJoi({ field: { [operator]: compareValue } } as FieldFilter);

		expect(schema.validate({ field: valid }).error).toBeUndefined();
		expect(schema.validate({ field: invalid }).error).toBeDefined();
	});

	it(`reports the nieq error type for a _nieq mismatch`, () => {
		const schema = generateJoi({ field: { _nieq: 'Field' } } as FieldFilter);

		expect(schema.validate({ field: 'FIELD' }).error?.details[0]?.type).toBe('string.nieq');
	});

	it.each([
		['_ieq', 'string.ieq'],
		['_contains', 'string.contains'],
		['_icontains', 'string.icontains'],
		['_starts_with', 'string.pattern.name'],
		['_istarts_with', 'string.pattern.name'],
		['_ends_with', 'string.pattern.name'],
		['_iends_with', 'string.pattern.name'],
	])(`reports the operator error instead of string.empty for an empty string with %s`, (operator, type) => {
		const schema = generateJoi({ field: { [operator]: 'field' } } as FieldFilter);

		expect(schema.validate({ field: '' }).error?.details[0]?.type).toBe(type);
	});

	it.each(['_nieq', '_ncontains', '_nicontains', '_nstarts_with', '_nistarts_with', '_nends_with', '_niends_with'])(
		`accepts an empty string with %s`,
		(operator) => {
			const schema = generateJoi({ field: { [operator]: 'field' } } as FieldFilter);

			expect(schema.validate({ field: '' }).error).toBeUndefined();
		},
	);

	it(`returns the correct schema for a _nicontains with null value`, () => {
		const mockFieldFilter = { field: { _nicontains: null } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(true),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a _starts_with match`, () => {
		const mockFieldFilter = { field: { _starts_with: 'field' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.string()
				.min(0)
				.pattern(new RegExp(`^${escapeRegExp('field')}.*`), {
					name: 'starts_with',
				}),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a _starts_with with null value`, () => {
		const mockFieldFilter = { field: { _starts_with: null } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(true),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a _nstarts_with with match`, () => {
		const mockFieldFilter = { field: { _nstarts_with: 'field' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.string()
				.min(0)
				.pattern(new RegExp(`^${escapeRegExp('field')}.*`), {
					name: 'nstarts_with',
					invert: true,
				})
				.allow(null),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a _nstarts_with with null value`, () => {
		const mockFieldFilter = { field: { _nstarts_with: null } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(true),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a _istarts_with match`, () => {
		const mockFieldFilter = { field: { _istarts_with: 'field' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.string()
				.min(0)
				.pattern(new RegExp(`^${escapeRegExp('field')}.*`, 'i'), {
					name: 'istarts_with',
				}),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a _istarts_with with null value`, () => {
		const mockFieldFilter = { field: { _istarts_with: null } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(true),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a _nistarts_with match`, () => {
		const mockFieldFilter = { field: { _nistarts_with: 'field' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.string()
				.min(0)
				.pattern(new RegExp(`^${escapeRegExp('field')}.*`, 'i'), {
					name: 'nistarts_with',
					invert: true,
				})
				.allow(null),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a _nistarts_with with null value`, () => {
		const mockFieldFilter = { field: { _nistarts_with: null } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(true),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an ends_with match`, () => {
		const mockFieldFilter = { field: { _ends_with: 'field' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.string().min(0).pattern(new RegExp(`field$`), {
				name: 'ends_with',
			}),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an ends_with with null value`, () => {
		const mockFieldFilter = { field: { _ends_with: null } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(true),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a doesnt _nends_with match`, () => {
		const mockFieldFilter = { field: { _nends_with: 'field' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.string()
				.min(0)
				.pattern(new RegExp(`field$`), {
					name: 'nends_with',
					invert: true,
				})
				.allow(null),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a doesnt _nends_with with null value`, () => {
		const mockFieldFilter = { field: { _nends_with: null } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(true),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an iends_with match`, () => {
		const mockFieldFilter = { field: { _iends_with: 'field' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.string().min(0).pattern(new RegExp(`field$`, 'i'), {
				name: 'iends_with',
			}),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an iends_with with null value`, () => {
		const mockFieldFilter = { field: { _iends_with: null } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(true),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a doesnt _niends_with match`, () => {
		const mockFieldFilter = { field: { _niends_with: 'field' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.string()
				.min(0)
				.pattern(new RegExp(`field$`, 'i'), {
					name: 'niends_with',
					invert: true,
				})
				.allow(null),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a doesnt _niends_with with null value`, () => {
		const mockFieldFilter = { field: { _niends_with: null } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(true),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _in match`, () => {
		const mockFieldFilter = { field: { _in: 'field' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(...'field'),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _in number array match`, () => {
		const mockFieldFilter = { field: { _in: [1] } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(...[1]),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _in a string array match`, () => {
		const mockFieldFilter = { field: { _in: ['field', 'secondField'] } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(...['field', 'secondField']),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for a _nin match`, () => {
		const mockFieldFilter = { field: { _nin: 'field' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().not(...'field'),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _nin number array match`, () => {
		const mockFieldFilter = { field: { _nin: [1] } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().not(...[1]),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _nin a string array match`, () => {
		const mockFieldFilter = { field: { _nin: ['field', 'secondField'] } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().not(...['field', 'secondField']),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _gt number match`, () => {
		const mockFieldFilter = { field: { _gt: 1 } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.number().greater(1),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _gt date match`, () => {
		const mockFieldFilter = { field: { _gt: date } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.date().greater(date),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _gt string match`, () => {
		const mockFieldFilter = { field: { _gt: date.toISOString() } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.date().greater(date),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _gte number match`, () => {
		const mockFieldFilter = { field: { _gte: 1 } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.number().min(1),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _gte date match`, () => {
		const mockFieldFilter = { field: { _gte: date } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.date().min(date),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _gte string match`, () => {
		const mockFieldFilter = { field: { _gte: date.toISOString() } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.date().min(date),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _lt number match`, () => {
		const mockFieldFilter = { field: { _lt: 1 } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.number().less(1),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _lt date match`, () => {
		const mockFieldFilter = { field: { _lt: date } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.date().less(date),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _lt string match`, () => {
		const mockFieldFilter = { field: { _lt: date.toISOString() } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.date().less(date),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _lte number match`, () => {
		const mockFieldFilter = { field: { _lte: 1 } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.number().max(1),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _lte date match`, () => {
		const mockFieldFilter = { field: { _lte: date } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.date().max(date),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _lte string match`, () => {
		const mockFieldFilter = { field: { _lte: date.toISOString() } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.date().max(date),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _null match`, () => {
		const mockFieldFilter = { field: { _null: null } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().valid(null),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _nnull match`, () => {
		const mockFieldFilter = { field: { _nnull: null } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().invalid(null),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _empty match`, () => {
		const mockFieldFilter = { field: { _empty: '' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().valid(null, ''),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _nempty match`, () => {
		const mockFieldFilter = { field: { _nempty: '' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().invalid(null, ''),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _between number match`, () => {
		const mockFieldFilter = { field: { _between: [1, 3] } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.number().min(1).max(3),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _between float match`, () => {
		const mockFieldFilter = { field: { _between: [1.111, 3.333] } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.number().min(1.111).max(3.333),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _between date match`, () => {
		const mockFieldFilter = { field: { _between: [date, compareDate] } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.date().min(date).max(compareDate),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _nbetween number match`, () => {
		const mockFieldFilter = { field: { _nbetween: [1, 3] } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.alternatives().try(Joi.number().less(1), Joi.number().greater(3)).allow(null),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _nbetween float match`, () => {
		const mockFieldFilter = { field: { _nbetween: [1.111, 3.333] } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.alternatives().try(Joi.number().less(1.111), Joi.number().greater(3.333)).allow(null),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _nbetween date match`, () => {
		const mockFieldFilter = { field: { _nbetween: [date, compareDate] } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.alternatives().try(Joi.date().less(date), Joi.date().greater(compareDate)).allow(null),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _submitted match`, () => {
		const mockFieldFilter = { field: { _submitted: '' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().required(),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _regex match when wrapped`, () => {
		const mockFieldFilter = { field: { _regex: '/.*field$/' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.string().min(0).regex(new RegExp(`.*field$`)),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _regex match when unwrapped`, () => {
		const mockFieldFilter = { field: { _regex: '.*field$' } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.string().min(0).regex(new RegExp(`.*field$`)),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	it(`returns the correct schema for an _regex match with null value`, () => {
		const mockFieldFilter = { field: { _regex: null } } as FieldFilter;

		const mockSchema = Joi.object({
			field: Joi.any().equal(true),
		})
			.unknown()
			.describe();

		expect(generateJoi(mockFieldFilter).describe()).toStrictEqual(mockSchema);
	});

	describe(`ends_with matching`, () => {
		const accepts = (filter: FieldFilter, value: string) =>
			generateJoi(filter).validate({ field: value }).error === undefined;

		// Dropping the leading `.*` from the pattern must not move any of these. In JS `$` is the end
		// of the string rather than the end of a line, so a trailing newline is still not a match.
		it.each<[string, string, boolean]>([
			['the suffix on its own', 'field', true],
			['a longer value ending in it', 'my_field', true],
			['the suffix followed by more', 'field_name', false],
			['a prefix of the suffix', 'fiel', false],
			['the suffix after a newline', 'first\nfield', true],
			['the suffix before a trailing newline', 'field\n', false],
		])(`should accept %s: %j`, (_label, value, expected) => {
			expect(accepts({ field: { _ends_with: 'field' } } as FieldFilter, value)).toBe(expected);
			expect(accepts({ field: { _nends_with: 'field' } } as FieldFilter, value)).toBe(!expected);
		});

		it(`should ignore case only for the insensitive operators`, () => {
			expect(accepts({ field: { _ends_with: 'field' } } as FieldFilter, 'my_FIELD')).toBe(false);
			expect(accepts({ field: { _iends_with: 'field' } } as FieldFilter, 'my_FIELD')).toBe(true);
			expect(accepts({ field: { _niends_with: 'field' } } as FieldFilter, 'my_FIELD')).toBe(false);
		});

		it(`should treat the compared value as a literal rather than a pattern`, () => {
			expect(accepts({ field: { _ends_with: 'a.c' } } as FieldFilter, 'xa.c')).toBe(true);
			expect(accepts({ field: { _ends_with: 'a.c' } } as FieldFilter, 'xabc')).toBe(false);
		});

		it(`should finish on a long value that does not match`, () => {
			// The pattern was `.*field$`, which backtracks from the end of the value at every start
			// position. At this length that took ~16s, so a regression fails on the test timeout
			// rather than on a measured duration.
			expect(accepts({ field: { _ends_with: 'field' } } as FieldFilter, 'a'.repeat(200_000))).toBe(false);
		});
	});
});

describe(`generateJoi matching like SQL`, () => {
	const accepts = (filter: Record<string, unknown>, value: unknown) =>
		generateJoi({ field: filter } as FieldFilter).validate({ field: value }).error === undefined;

	it.each<[Record<string, unknown>, unknown, boolean]>([
		[{ _nbetween: [1, 3] }, 0, true],
		[{ _nbetween: [1, 3] }, 4, true],
		[{ _nbetween: [1, 3] }, 2, false],
		[{ _nbetween: ['2020-01-01', '2021-01-01'] }, '2019-06-01', true],
		[{ _nbetween: ['2020-01-01', '2021-01-01'] }, '2020-06-01', false],
	])(`should read %j as outside the range for %j: %s`, (filter, value, expected) => {
		expect(accepts(filter, value)).toBe(expected);
	});

	it.each([
		{ _neq: 'a' },
		{ _nin: ['a'] },
		{ _nieq: 'a' },
		{ _ncontains: 'a' },
		{ _nicontains: 'a' },
		{ _nstarts_with: 'a' },
		{ _nistarts_with: 'a' },
		{ _nends_with: 'a' },
		{ _niends_with: 'a' },
		{ _nbetween: [1, 3] },
	])(`should accept null for %j`, (filter) => {
		expect(accepts(filter, null)).toBe(true);
	});

	it.each<[Record<string, unknown>, unknown, boolean]>([
		[{ _empty: true }, null, true],
		[{ _empty: true }, '', true],
		[{ _empty: true }, 'a', false],
		[{ _nempty: true }, null, false],
		[{ _nempty: true }, '', false],
		[{ _nempty: true }, 'a', true],
		[{ _empty: false }, null, false],
		[{ _nempty: false }, '', true],
		[{ _null: false }, null, false],
		[{ _null: false }, 'a', true],
		[{ _nnull: false }, null, true],
	])(`should read %j for %j as %s`, (filter, value, expected) => {
		expect(accepts(filter, value)).toBe(expected);
	});
});
