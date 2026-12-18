import type { Filter } from '@directus/types';
import { describe, expect, test } from 'vitest';
import { shiftLogicalOperatorsUp } from './shift-logical-operators.js';

describe('shiftLogicalOperatorsUp', () => {
	test('should move a logical operator above its field', () => {
		expect(shiftLogicalOperatorsUp({ date: { _and: [{ _gte: 1 }, { _lte: 2 }] } } as Filter)).toEqual({
			_and: [{ date: { _gte: 1 } }, { date: { _lte: 2 } }],
		});
	});

	test('should move it through several fields', () => {
		expect(shiftLogicalOperatorsUp({ author: { name: { _or: [{ _eq: 'a' }, { _eq: 'b' }] } } })).toEqual({
			_or: [{ author: { name: { _eq: 'a' } } }, { author: { name: { _eq: 'b' } } }],
		});
	});

	test('should not move it out of _some or _none', () => {
		const filter = { tags: { _none: { _or: [{ tag: { _eq: 'a' } }, { tag: { _eq: 'b' } }] } } };

		expect(shiftLogicalOperatorsUp(filter)).toEqual(filter);
	});
});
