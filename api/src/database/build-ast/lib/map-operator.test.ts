import { describe, expect, test } from 'vitest';
import { mapOperator, toQueryOperator } from './map-operator.js';

describe('mapOperator', () => {
	test.each([
		['_eq', 'a', { operator: '_eq', insensitive: false, negated: false, value: 'a' }],
		['_neq', 'a', { operator: '_eq', insensitive: false, negated: true, value: 'a' }],
		['_ieq', 'a', { operator: '_eq', insensitive: true, negated: false, value: 'a' }],
		['_nieq', 'a', { operator: '_eq', insensitive: true, negated: true, value: 'a' }],
		['_lt', 1, { operator: '_lt', insensitive: false, negated: false, value: 1 }],
		['_gte', 1, { operator: '_gte', insensitive: false, negated: false, value: 1 }],
		['_nin', [1], { operator: '_in', insensitive: false, negated: true, value: [1] }],
		['_nbetween', [1, 2], { operator: '_between', insensitive: false, negated: true, value: [1, 2] }],
		['_nicontains', 'a', { operator: '_contains', insensitive: true, negated: true, value: 'a' }],
		['_istarts_with', 'a', { operator: '_starts_with', insensitive: true, negated: false, value: 'a' }],
		['_nends_with', 'a', { operator: '_ends_with', insensitive: false, negated: true, value: 'a' }],
		['_nintersects_bbox', {}, { operator: '_intersects_bbox', insensitive: false, negated: true, value: {} }],
	])('should map %s', (operator, value, expected) => {
		expect(mapOperator(operator, value)).toEqual(expected);
	});

	test.each([
		['_null', true, false],
		['_null', false, true],
		['_nnull', true, true],
		['_nnull', false, false],
		['_null', '', false],
	])('should map %s: %j to _null, negated: %s', (operator, value, negated) => {
		expect(mapOperator(operator, value)).toEqual({ operator: '_null', insensitive: false, negated, value: null });
	});

	test.each([
		['_empty', true, false],
		['_nempty', false, false],
		['_nempty', true, true],
	])('should map %s: %j to _empty, negated: %s', (operator, value, negated) => {
		expect(mapOperator(operator, value)).toEqual({ operator: '_empty', insensitive: false, negated, value: null });
	});

	test.each([
		['_eq', false],
		['_ieq', false],
		['_neq', true],
		['_nieq', true],
	])('should map %s: null to _null, negated: %s', (operator, negated) => {
		expect(mapOperator(operator, null)).toEqual({ operator: '_null', insensitive: false, negated, value: null });
	});

	test('should keep _json as it is', () => {
		expect(mapOperator('_json', { a: { _eq: 1 } })).toEqual({
			operator: '_json',
			insensitive: false,
			negated: false,
			value: { a: { _eq: 1 } },
		});
	});

	test('should throw on an operator validateOperator would have refused', () => {
		expect(() => mapOperator('_regex', 'a')).toThrowError('Unexpected filter operator "_regex"');
	});
});

describe('toQueryOperator', () => {
	test.each([
		'_eq',
		'_neq',
		'_ieq',
		'_nieq',
		'_in',
		'_nin',
		'_between',
		'_nbetween',
		'_nnull',
		'_null',
		'_empty',
		'_nempty',
		'_contains',
		'_ncontains',
		'_icontains',
		'_nicontains',
		'_starts_with',
		'_nistarts_with',
		'_iends_with',
		'_intersects',
		'_nintersects',
		'_nintersects_bbox',
		'_gt',
		'_lte',
	])('should give back %s', (operator) => {
		expect(toQueryOperator(mapOperator(operator, 'a'))).toBe(operator);
	});
});
