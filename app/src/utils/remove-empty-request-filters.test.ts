import { describe, expect, test } from 'vitest';
import { removeEmptyRequestFilters } from './remove-empty-request-filters';

describe('removeEmptyRequestFilters', () => {
	test('should clean the filter and deep of the params', () => {
		const config = {
			url: '/items/articles',
			params: { filter: { _and: [{ _and: [] }] }, deep: { author: { _filter: { _or: [] } } }, limit: 25 },
		};

		expect(removeEmptyRequestFilters(config)).toEqual({
			url: '/items/articles',
			params: { filter: {}, deep: { author: { _filter: {} } }, limit: 25 },
			data: undefined,
		});
	});

	test('should clean a filter sent as a JSON string', () => {
		const filter = { _and: [{ data: { _json: { a: { _eq: 1 } } } }, { _and: [] }] };

		expect(removeEmptyRequestFilters({ params: { filter: JSON.stringify(filter) } }).params).toEqual({
			filter: JSON.stringify({ _and: [{ data: { _json: { a: { _eq: 1 } } } }] }),
		});
	});

	test('should clean a query in the body', () => {
		const config = { data: { query: { filter: { title: {}, status: { _eq: 'a' } } }, data: { status: 'b' } } };

		expect(removeEmptyRequestFilters(config).data).toEqual({
			query: { filter: { status: { _eq: 'a' } } },
			data: { status: 'b' },
		});
	});

	test('should leave other params and bodies alone', () => {
		const config = { params: { fields: ['*'] }, data: { title: 'a' } };

		expect(removeEmptyRequestFilters(config)).toEqual(config);
	});
});
