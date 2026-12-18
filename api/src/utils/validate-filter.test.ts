import { describe, expect, test } from 'vitest';
import { validateBoolean, validateFilter, validateGeometry } from './validate-filter.js';

describe('validateBoolean', () => {
	test.each([true, '', null, false])('should allow value %s', (value: unknown) => {
		expect(() => validateBoolean(value, 'test')).not.toThrowError();
	});

	test.each([undefined, 'wrong'])('should fail on value %s', (value: unknown) => {
		expect(() => validateBoolean(value, 'test')).toThrowError('"test" has to be a boolean');
	});
});

describe('validateGeometry', () => {
	test.each([
		'',
		null,
		{
			type: 'Point',
			coordinates: [30.0, 10.0],
		},
	])('should allow value %s', (value: unknown) => {
		expect(() => validateGeometry(value, 'test')).not.toThrowError();
	});

	test.each([undefined, 'wrong', {}])('should fail on value %s', (value: unknown) => {
		expect(() => validateGeometry(value, 'test')).toThrowError('"test" has to be a valid GeoJSON object');
	});
});

describe('_json', () => {
	// Wraps a _json value in a minimal filter
	const withJson = (jsonValue: unknown) => ({ metadata: { _json: jsonValue } });

	describe('valid _json filter values', () => {
		test('accepts a simple _eq condition', () => {
			expect(() => validateFilter(withJson({ color: { _eq: 'red' } }))).not.toThrowError();
		});

		test('accepts a _null boolean condition', () => {
			expect(() => validateFilter(withJson({ brand: { _null: true } }))).not.toThrowError();
		});

		test('accepts a _nnull boolean condition', () => {
			expect(() => validateFilter(withJson({ brand: { _nnull: true } }))).not.toThrowError();
		});

		test('accepts a _in array condition', () => {
			expect(() => validateFilter(withJson({ color: { _in: ['red', 'blue'] } }))).not.toThrowError();
		});

		test('accepts a _between array condition', () => {
			expect(() => validateFilter(withJson({ level: { _between: [1, 5] } }))).not.toThrowError();
		});

		test('accepts a nested dot-path key', () => {
			expect(() => validateFilter(withJson({ 'settings.theme': { _eq: 'dark' } }))).not.toThrowError();
		});

		test('accepts _or as an array of sub-filter objects', () => {
			expect(() =>
				validateFilter(withJson({ _or: [{ color: { _eq: 'red' } }, { color: { _eq: 'blue' } }] })),
			).not.toThrowError();
		});

		test('accepts _and as an array of sub-filter objects', () => {
			expect(() =>
				validateFilter(withJson({ _and: [{ color: { _eq: 'red' } }, { brand: { _eq: 'BrandX' } }] })),
			).not.toThrowError();
		});

		test('accepts _or containing a nested _and', () => {
			expect(() =>
				validateFilter(
					withJson({
						_or: [{ _and: [{ color: { _eq: 'red' } }, { level: { _lt: 5 } }] }, { brand: { _eq: 'BrandY' } }],
					}),
				),
			).not.toThrowError();
		});

		test('accepts multiple path conditions in one object (implicit AND)', () => {
			expect(() => validateFilter(withJson({ color: { _eq: 'red' }, brand: { _nnull: true } }))).not.toThrowError();
		});
	});

	describe('invalid _json filter values', () => {
		test('throws when _json value is null', () => {
			expect(() => validateFilter(withJson(null))).toThrowError('"_json" filter value must be an object');
		});

		test('throws when _json value is a string', () => {
			expect(() => validateFilter(withJson('not-an-object'))).toThrowError('"_json" filter value must be an object');
		});

		test('throws when _json value is an array', () => {
			expect(() => validateFilter(withJson([{ color: { _eq: 'red' } }]))).toThrowError(
				'"_json" filter value must be an object',
			);
		});

		test('throws when _json value is a number', () => {
			expect(() => validateFilter(withJson(42))).toThrowError('"_json" filter value must be an object');
		});

		test('throws when _or inside _json is not an array', () => {
			expect(() => validateFilter(withJson({ _or: { color: { _eq: 'red' } } }))).toThrowError(
				'"_json" logical operator "_or" must be an array',
			);
		});

		test('throws when _and inside _json is not an array', () => {
			expect(() => validateFilter(withJson({ _and: { color: { _eq: 'red' } } }))).toThrowError(
				'"_json" logical operator "_and" must be an array',
			);
		});

		test('throws when _or inside _json contains a null entry', () => {
			expect(() => validateFilter(withJson({ _or: [null] }))).toThrowError('"_json" filter value must be an object');
		});

		test('throws when inner filter for a path key is a primitive (string)', () => {
			expect(() => validateFilter(withJson({ color: 'not-an-object' }))).toThrowError(
				'"_json" inner filter for path "color" must be an object',
			);
		});

		test('throws when inner filter for a path key is a number', () => {
			expect(() => validateFilter(withJson({ level: 5 }))).toThrowError(
				'"_json" inner filter for path "level" must be an object',
			);
		});

		test('throws when _eq inside _json receives an empty string', () => {
			expect(() => validateFilter(withJson({ color: { _eq: '' } }))).toThrowError(
				`You can't filter for an empty string`,
			);
		});

		test('throws when _in inside _json receives a string instead of an array', () => {
			expect(() => validateFilter(withJson({ color: { _in: 'red' } }))).toThrowError(
				'"_in" has to be an array of values',
			);
		});

		test('throws when _in inside _json receives an empty array', () => {
			expect(() => validateFilter(withJson({ color: { _in: [] } }))).toThrowError('"_in" has to be an array of values');
		});

		test('throws when _nin inside _json receives an empty array', () => {
			expect(() => validateFilter(withJson({ color: { _nin: [] } }))).toThrowError(
				'"_nin" has to be an array of values',
			);
		});

		test('throws when _between inside _json receives a non-array', () => {
			expect(() => validateFilter(withJson({ level: { _between: 5 } }))).toThrowError(
				'"_between" has to be an array of values',
			);
		});

		test('throws when _between inside _json receives an empty array', () => {
			expect(() => validateFilter(withJson({ level: { _between: [] } }))).toThrowError(
				'"_between" has to be an array of values',
			);
		});

		test('throws when _null inside _json receives a non-boolean', () => {
			expect(() => validateFilter(withJson({ color: { _null: 'yes' } }))).toThrowError('"_null" has to be a boolean');
		});

		test('throws when _nnull inside _json receives a non-boolean', () => {
			expect(() => validateFilter(withJson({ color: { _nnull: 'yes' } }))).toThrowError('"_nnull" has to be a boolean');
		});

		test('throws when a json path key is nested inside another json path key', () => {
			expect(() => validateFilter(withJson({ 'a.b': { 'c[0]': { _eq: 1 } } }))).toThrowError(
				'"_json" path "a.b" cannot contain a nested path "c[0]"; use a single flat path like "a.b.c[0]"',
			);
		});

		test('throws when a simple nested path is used instead of a flat path', () => {
			expect(() => validateFilter(withJson({ color: { theme: { _eq: 'red' } } }))).toThrowError(
				'"_json" path "color" cannot contain a nested path "theme"; use a single flat path like "color.theme"',
			);
		});

		describe('invalid path syntax', () => {
			test.each([
				['recursive descent', 'settings..theme'],
				['wildcard', 'items.*'],
				['filter expression', 'items[?(@.price)]'],
				['script expression', 'items[(@.length-1)]'],
				['root identifier', '$.color'],
				['current node', '@.color'],
				['negative array index', 'items[-1]'],
				['empty brackets', 'items[]'],
				['single quote (SQL injection)', "color'--"],
			])('throws for %s path "%s"', (_label, path) => {
				expect(() => validateFilter(withJson({ [path]: { _eq: 'x' } }))).toThrowError(
					'Invalid JSON path: unsupported path expression',
				);
			});
		});
	});

	describe('valid path syntax', () => {
		test.each([
			['array index', 'items[0]'],
			['nested dot-path with index', 'settings.items[2].color'],
			['unicode letter path', 'données'],
		])('accepts %s path "%s"', (_label, path) => {
			expect(() => validateFilter(withJson({ [path]: { _eq: 'x' } }))).not.toThrowError();
		});
	});
});

describe('validateFilter', () => {
	test('should check every key of an object with several keys', () => {
		expect(() => validateFilter({ title: { _eq: 'a', _in: [] } })).toThrowError('"_in" has to be an array of values');
	});

	test('should check a plain value as _eq', () => {
		expect(() => validateFilter({ title: '' })).toThrowError(`You can't filter for an empty string in "_eq"`);
	});

	test('should refuse a logical operator that is not an array', () => {
		expect(() => validateFilter({ _or: { title: { _eq: 'a' } } })).toThrowError('"_or" has to be an array of filters');
	});

	test('should check inside _some and _none', () => {
		expect(() => validateFilter({ tags: { _some: { tag: { _null: 'yes' } } } })).toThrowError(
			'"_null" has to be a boolean',
		);
	});

	test.each([
		{ archived_at: { _null: '$CURRENT_USER.flag' } },
		{ owner: { _eq: '$CURRENT_USER' } },
		{ location: { _intersects: '$CURRENT_USER.area' } },
	])('should accept a dynamic variable in %j', (filter) => {
		expect(() => validateFilter(filter)).not.toThrowError();
	});

	test('should refuse a field without a filter', () => {
		expect(() => validateFilter({ author: { name: null } })).toThrowError(
			`The filter for "name" can't be empty. Use "_null" instead`,
		);
	});

	test('should refuse a logical operator holding something other than filters', () => {
		expect(() => validateFilter({ _and: [{ title: { _eq: 'a' } }, null] })).toThrowError(
			'"_and" has to be an array of filters',
		);
	});

	test('should accept null and an empty object', () => {
		expect(() => validateFilter(null)).not.toThrowError();
		expect(() => validateFilter({})).not.toThrowError();
	});
});

describe('empty filters', () => {
	test.each<[Record<string, unknown>, string]>([
		[{ _and: [] }, '"_and" can\'t be empty'],
		[{ _or: [{}] }, '"_or" can\'t hold an empty filter'],
		[{ title: {} }, 'The filter for "title" can\'t be empty'],
		[{ tags: { _some: {} } }, '"_some" can\'t be empty'],
		[{ tags: { _none: {} } }, '"_none" can\'t be empty'],
		[{ _and: [{ _or: [] }] }, '"_or" can\'t be empty'],
		[{ author: { name: {} } }, 'The filter for "name" can\'t be empty'],
		[{ data: { _json: {} } }, '"_json" filter value can\'t be empty'],
		[{ data: { _json: { color: {} } } }, '"_json" inner filter for path "color" can\'t be empty'],
		[{ data: { _json: { _or: [] } } }, '"_json" logical operator "_or" can\'t be empty'],
	])('should refuse %j', (filter, reason) => {
		expect(() => validateFilter(filter)).toThrowError(reason);
	});

	test('should accept {} as the whole filter', () => {
		expect(() => validateFilter({})).not.toThrowError();
	});
});
