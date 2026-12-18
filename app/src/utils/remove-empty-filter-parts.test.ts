import type { Filter } from '@directus/types';
import { describe, expect, test } from 'vitest';
import { removeEmptyDeepFilterParts, removeEmptyFilterParts } from './remove-empty-filter-parts';

describe('removeEmptyFilterParts', () => {
	test('should remove an empty group the filter builder creates', () => {
		expect(removeEmptyFilterParts({ _and: [{ title: { _eq: 'a' } }, { _and: [] }] })).toEqual({
			_and: [{ title: { _eq: 'a' } }],
		});
	});

	test('should remove groups that only hold empty groups', () => {
		expect(removeEmptyFilterParts({ _and: [{ _or: [{ _and: [] }] }] })).toEqual({});
	});

	test('should remove fields without an operator and empty _some/_none', () => {
		expect(
			removeEmptyFilterParts({ title: {}, author: { name: {} }, tags: { _some: {} }, status: { _eq: 'a' } } as Filter),
		).toEqual({ status: { _eq: 'a' } });
	});

	test('should keep operator values as they are', () => {
		const filter = { id: { _in: [] }, data: { _json: { a: { _eq: 1 } } }, owner: { _null: true } } as Filter;

		expect(removeEmptyFilterParts(filter)).toEqual(filter);
	});
});

describe('removeEmptyDeepFilterParts', () => {
	test('should clean _filter at every level and keep the rest', () => {
		expect(
			removeEmptyDeepFilterParts({
				author: { _filter: { _and: [] }, _limit: 1, articles: { _filter: { title: { _eq: 'a' }, tags: {} } } },
			}),
		).toEqual({ author: { _filter: {}, _limit: 1, articles: { _filter: { title: { _eq: 'a' } } } } });
	});
});
