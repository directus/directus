import { CollectionInactiveError, ForbiddenError, InvalidQueryError } from '@directus/errors';
import { describe, expect, test } from 'vitest';
import { rulesFrom, schema } from '../../test-utils/build-ast.js';
import { buildCountNode } from './build-count-node.js';

describe('buildCountNode', () => {
	test('should keep every case, not only those of requested fields', () => {
		const rules = rulesFrom([
			{ collection: 'articles', permissions: { status: { _eq: 'a' } }, fields: ['id'] },
			{ collection: 'articles', permissions: { rating: { _gt: 1 } }, fields: ['body'] },
		]);

		const node = buildCountNode({ collection: 'articles', filter: null, search: null }, { schema, rules });

		expect(node.cases.map(({ rule }) => rule)).toEqual([{ status: { _eq: 'a' } }, { rating: { _gt: 1 } }]);
	});

	test('should refuse an inactive collection, with or without a filter', () => {
		expect(() =>
			buildCountNode({ collection: 'archive', filter: null, search: null }, { schema, rules: null }),
		).toThrow(CollectionInactiveError);

		expect(() =>
			buildCountNode({ collection: 'archive', filter: { title: { _eq: 'a' } }, search: null }, { schema, rules: null }),
		).toThrow(CollectionInactiveError);
	});

	test('should check field access on the filter', () => {
		const rules = rulesFrom([{ collection: 'articles', fields: ['id'] }]);

		expect(() =>
			buildCountNode({ collection: 'articles', filter: { title: { _eq: 'a' } }, search: null }, { schema, rules }),
		).toThrow(ForbiddenError);
	});

	test("should append the system query's filter without checking field access", () => {
		const rules = rulesFrom([{ collection: 'articles', fields: ['id'] }]);

		const node = buildCountNode(
			{
				collection: 'articles',
				filter: { id: { _eq: 1 } },
				systemQuery: { filter: { title: { _eq: 'a' } } },
				search: null,
			},
			{ schema, rules },
		);

		expect(node.query.filter).toEqual([
			expect.objectContaining({ kind: 'conditional', operator: '_eq', value: 1 }),
			expect.objectContaining({ kind: 'conditional', operator: '_eq', value: 'a' }),
		]);
	});

	test('should fail a path through a field that is not a relation', () => {
		expect(() =>
			buildCountNode(
				{ collection: 'articles', filter: { title: { foo: { _eq: 1 } } }, search: null },
				{ schema, rules: null },
			),
		).toThrow(InvalidQueryError);
	});

	test('should fail a rule that does not resolve', () => {
		const rules = rulesFrom([{ collection: 'articles', permissions: { gone: { _eq: 1 } } }]);

		expect(() => buildCountNode({ collection: 'articles', filter: null, search: null }, { schema, rules })).toThrow(
			ForbiddenError,
		);
	});

	test('should resolve the search', () => {
		const node = buildCountNode({ collection: 'articles', filter: null, search: 'a' }, { schema, rules: null });

		expect(node.query.search?.fields.map(({ field }) => field.field)).toEqual([
			'title',
			'status',
			'body',
			'item',
			'collection',
		]);
	});
});
