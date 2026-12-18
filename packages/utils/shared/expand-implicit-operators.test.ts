import type { Filter } from '@directus/types';
import { describe, expect, test } from 'vitest';
import { expandImplicitOperators } from './expand-implicit-operators.js';

describe('expandImplicitOperators', () => {
	test('should turn a plain value into _eq', () => {
		expect(expandImplicitOperators({ title: 'Hello World' } as Filter)).toEqual({ title: { _eq: 'Hello World' } });
	});

	test('should turn several operators into an _and', () => {
		expect(expandImplicitOperators({ title: { _starts_with: 'A', _ends_with: 'B' } })).toEqual({
			title: { _and: [{ _starts_with: 'A' }, { _ends_with: 'B' }] },
		});
	});

	test('should turn several fields inside an _or branch into an _and', () => {
		expect(expandImplicitOperators({ _or: [{ title: { _eq: 'A' }, author: { name: { _eq: 'Tim' } } }] })).toEqual({
			_or: [{ _and: [{ title: { _eq: 'A' } }, { author: { name: { _eq: 'Tim' } } }] }],
		});
	});

	test('should expand inside _some and _none', () => {
		expect(expandImplicitOperators({ tags: { _some: { tag: 'a' } } } as Filter)).toEqual({
			tags: { _some: { tag: { _eq: 'a' } } },
		});
	});

	test('should not move logical operators', () => {
		const filter = { title: { _and: [{ _gte: 1 }, { _lte: 2 }] } } as Filter;

		expect(expandImplicitOperators(filter)).toEqual(filter);
	});

	test('should leave operator values alone', () => {
		const filter = { data: { _json: { a: { _eq: 1 }, b: { _eq: 2 } } } } as Filter;

		expect(expandImplicitOperators(filter)).toEqual(filter);
	});

	test('should keep {} and null', () => {
		expect(expandImplicitOperators({})).toEqual({});
		expect(expandImplicitOperators(null)).toBeNull();
		expect(expandImplicitOperators({ title: null } as unknown as Filter)).toEqual({ title: null });
	});
});
