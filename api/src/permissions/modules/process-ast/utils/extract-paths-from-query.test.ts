import type { Filter, Query } from '@directus/types';
import { describe, expect, test, vi } from 'vitest';
import { extractPathsFromQuery } from './extract-paths-from-query.js';

vi.mock('@directus/env', () => ({
	useEnv: vi.fn().mockReturnValue({
		MAX_JSON_QUERY_DEPTH: 10,
	}),
}));

test('Returns empty lists when query does not contain filter sort or aggregate', () => {
	expect(extractPathsFromQuery({})).toEqual({ actionPaths: [], readPaths: [] });
});

test('Returns flattened filter paths if filter exists', () => {
	const query: Query = {
		filter: {
			author: {
				name: {
					_eq: 'Rijk',
				},
			},
		},
	};

	expect(extractPathsFromQuery(query).readPaths).toEqual([['author', 'name']]);
});

test('Returns sort values split on `.`', () => {
	const query: Query = {
		sort: ['title', 'author.age'],
	};

	expect(extractPathsFromQuery(query).readPaths).toEqual([['title'], ['author', 'age']]);
});

test('Drops - from sort values', () => {
	const query: Query = {
		sort: ['-title'],
	};

	expect(extractPathsFromQuery(query).readPaths).toEqual([['title']]);
});

test('Returns fields used in aggregation', () => {
	const query: Query = {
		aggregate: {
			avg: ['price'],
			countDistinct: ['id', 'author.age'],
		},
	};

	expect(extractPathsFromQuery(query).actionPaths).toEqual([['price'], ['id'], ['author', 'age']]);
});

test('Returns fields used in grouping', () => {
	const query: Query = {
		group: ['category', 'author.email'],
	};

	expect(extractPathsFromQuery(query).actionPaths).toEqual([['category'], ['author', 'email']]);
});

test('Returns only unique field paths', () => {
	const query: Query = {
		aggregate: {
			countDistinct: ['category', 'author.email'],
		},
		group: ['category', 'author.email'],
	};

	expect(extractPathsFromQuery(query).actionPaths).toEqual([['category'], ['author', 'email']]);
});

test('Returns only unique filter paths', () => {
	const query: Query = {
		filter: {
			_or: [
				{
					author: { _eq: 'Rijk' },
				},
				{
					author: { _eq: 'Ben' },
				},
			],
		},
	};

	expect(extractPathsFromQuery(query).readPaths).toEqual([['author']]);
});

test('Does not include wildcard field from aggregate', () => {
	const query: Query = {
		aggregate: {
			count: ['*'],
		},
	};

	expect(extractPathsFromQuery(query).actionPaths).toEqual([]);
});

test('Extracts underlying field from json() sort expression', () => {
	const query: Query = {
		sort: ['json(metadata, color)'],
	};

	expect(extractPathsFromQuery(query).readPaths).toEqual([['metadata']]);
});

test('Extracts underlying field from descending json() sort expression', () => {
	const query: Query = {
		sort: ['-json(metadata, color)'],
	};

	expect(extractPathsFromQuery(query).readPaths).toEqual([['metadata']]);
});

test('Extracts underlying field from json() sort with dotted path', () => {
	const query: Query = {
		sort: ['json(metadata, dimensions.width)'],
	};

	expect(extractPathsFromQuery(query).readPaths).toEqual([['metadata']]);
});

test('Resolves alias to json() expression and extracts underlying field', () => {
	const query: Query = {
		sort: ['my_color'],
		alias: { my_color: 'json(metadata, color)' },
	};

	expect(extractPathsFromQuery(query).readPaths).toEqual([['metadata']]);
});

test('Resolves descending alias to json() expression and extracts underlying field', () => {
	const query: Query = {
		sort: ['-my_color'],
		alias: { my_color: 'json(metadata, color)' },
	};

	expect(extractPathsFromQuery(query).readPaths).toEqual([['metadata']]);
});

test('Resolves non-json alias to the target field name', () => {
	const query: Query = {
		sort: ['label'],
		alias: { label: 'name' },
	};

	expect(extractPathsFromQuery(query).readPaths).toEqual([['name']]);
});

test('Deduplicates when multiple json() sort expressions resolve to the same field', () => {
	const query: Query = {
		sort: ['json(metadata, color)', 'json(metadata, size)'],
	};

	expect(extractPathsFromQuery(query).readPaths).toEqual([['metadata']]);
});

describe('filter', () => {
	test('Flattens single level', () => {
		const filter: Filter = {
			author: {
				_eq: 1,
			},
		};

		expect(extractPathsFromQuery({ filter }).readPaths).toEqual([['author']]);
	});

	test('Flattens _eq shortcut', () => {
		const filter: Filter = {
			author: 'Rijk',
		} as Filter;

		expect(extractPathsFromQuery({ filter }).readPaths).toEqual([['author']]);
	});

	test.todo('Flattens single level and handles underscore in field names', () => {
		const filter: Filter = {
			_author: {
				_eq: 1,
			},
		};

		expect(extractPathsFromQuery({ filter }).readPaths).toEqual([['_author']]);
	});

	test('Flattens nested fields', () => {
		const filter: Filter = {
			author: {
				name: {
					_eq: 'Rijk',
				},
			},
		};

		expect(extractPathsFromQuery({ filter }).readPaths).toEqual([['author', 'name']]);
	});

	test('Flattens logical groups', () => {
		const filter: Filter = {
			_and: [
				{
					author: {
						name: {
							_eq: 'Rijk',
						},
					},
				},
				{
					author: {
						age: {
							_eq: 28,
						},
					},
				},
			],
		};

		expect(extractPathsFromQuery({ filter }).readPaths).toEqual([
			['author', 'name'],
			['author', 'age'],
		]);
	});

	test('Flattens nested logical groups', () => {
		const filter: Filter = {
			_and: [
				{
					_or: [
						{
							author: {
								name: {
									_eq: 'Rijk',
								},
							},
						},
						{
							_and: [
								{
									timestamp: {
										_gte: '2024-04-12',
									},
								},
								{
									author: {
										age: {
											_gt: 21,
										},
									},
								},
							],
						},
					],
				},
			],
		};

		expect(extractPathsFromQuery({ filter }).readPaths).toEqual([['author', 'name'], ['timestamp'], ['author', 'age']]);
	});

	test('Leaves function usage', () => {
		const filter: Filter = {
			'year(timestamp)': {
				_eq: 2024,
			},
		};

		expect(extractPathsFromQuery({ filter }).readPaths).toEqual([['year(timestamp)']]);
	});

	test.each(['_and', '_or'])('Checks inside of logical operator (%s)', (operator) => {
		const filter = {
			[operator]: [
				{
					author: { _eq: 'Rijk' },
					published: { year: { _eq: 2024 } },
				},
			],
		} as Filter;

		expect(extractPathsFromQuery({ filter }).readPaths).toEqual([['author'], ['published', 'year']]);
	});

	test.each(['_some', '_none'])('Checks inside of relational operator (%s)', (operator) => {
		const filter = {
			[operator]: {
				author: { _eq: 'Rijk' },
				published: { year: { _eq: 2024 } },
			},
		} as Filter;

		expect(extractPathsFromQuery({ filter }).readPaths).toEqual([['author'], ['published', 'year']]);
	});

	test('Does not look into operators that might contain objects', () => {
		const filter = {
			_intersects: {
				type: 'Point',
			},
		} as Filter;

		expect(extractPathsFromQuery({ filter }).readPaths).toEqual([]);
	});
});
