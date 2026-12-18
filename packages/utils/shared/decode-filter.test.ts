import type { Filter } from '@directus/types';
import { describe, expect, test } from 'vitest';
import { decodeFilter } from './decode-filter.js';

describe('decodeFilter', () => {
	test('should turn a list that qs parsed as an object back into an array', () => {
		expect(decodeFilter({ id: { _in: { 0: 1, 1: 2 } } } as unknown as Filter)).toEqual({ id: { _in: [1, 2] } });
	});

	test('should split a comma separated list', () => {
		expect(decodeFilter({ id: { _nin: '1,2' } } as unknown as Filter)).toEqual({ id: { _nin: ['1', '2'] } });
	});

	test('should parse GeoJSON passed as a string', () => {
		const point = { type: 'Point', coordinates: [1, 2] };

		expect(decodeFilter({ location: { _intersects: JSON.stringify(point) } } as Filter)).toEqual({
			location: { _intersects: point },
		});
	});

	test('should repair lists inside _json without splitting strings', () => {
		expect(
			decodeFilter({ data: { _json: { a: { _in: { 0: 'x' } }, b: { _in: '$CURRENT_ROLES' } } } } as unknown as Filter),
		).toEqual({ data: { _json: { a: { _in: ['x'] }, b: { _in: '$CURRENT_ROLES' } } } });
	});

	test('should keep the structure, including several keys and plain values', () => {
		const filter = { title: 'a', _or: [{ author: { name: { _eq: 'b' } } }], tags: { _some: { tag: 'c' } } };

		expect(decodeFilter(filter as Filter)).toEqual(filter);
	});

	test('should keep a GeoJSON string that is not JSON', () => {
		expect(decodeFilter({ location: { _intersects: '{ not json' } } as Filter)).toEqual({
			location: { _intersects: '{ not json' },
		});
	});

	test('should leave malformed values for validation to reject', () => {
		const filter = { _and: { a: 1 }, data: { _json: 'x' }, other: { _json: { _or: 'y', path: 5 } } };

		expect(decodeFilter(filter as unknown as Filter)).toEqual(filter);
	});

	test('should not resolve dynamic variables or coerce values', () => {
		expect(decodeFilter({ a: { _eq: '$NOW' }, b: { _null: 'true' } } as unknown as Filter)).toEqual({
			a: { _eq: '$NOW' },
			b: { _null: 'true' },
		});
	});
});
