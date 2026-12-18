import type { Filter } from '@directus/types';
import { describe, expect, test } from 'vitest';
import { coerceFilterValues } from './coerce-filter-values.js';

describe('coerceFilterValues', () => {
	test('should turn query string booleans and null into values', () => {
		expect(
			coerceFilterValues({
				a: { _null: 'true' },
				b: { _eq: 'false' },
				c: { _eq: 'null' },
				d: { _in: ['NULL', 'x'] },
			} as unknown as Filter),
		).toEqual({ a: { _null: true }, b: { _eq: false }, c: { _eq: null }, d: { _in: [null, 'x'] } });
	});
});
