import { SchemaBuilder } from '@directus/schema-builder';
import type { Query } from '@directus/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { FieldNode } from '../../types/index.js';
import { buildAst } from './build-ast.js';
import { parseFields } from './lib/parse-fields.js';
import { getSort } from './utils/get-sort.js';

vi.mock('./lib/parse-fields.js', () => ({ parseFields: vi.fn(() => []) }));
vi.mock('./utils/get-sort.js', () => ({ getSort: vi.fn(() => ['sort']) }));

const schema = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
	})
	.options({ versioning: true })
	.collection('categories', (c) => {
		c.field('id').id();
	})
	.build();

beforeEach(() => {
	vi.clearAllMocks();
});

describe('buildAst', () => {
	test('should build the root node of the collection from the parsed fields', () => {
		const node: FieldNode = { type: 'field', name: 'id', fieldKey: 'id', alias: false, whenCase: [] };
		vi.mocked(parseFields).mockReturnValueOnce([node]);

		const ast = buildAst({ collection: 'articles', query: { fields: ['id'] } }, { schema, access: null });

		expect(ast).toEqual({
			type: 'root',
			name: 'articles',
			query: { sort: ['sort'] },
			children: [node],
			cases: [],
			versioned: false,
		});
	});

	describe('fields', () => {
		test.each([
			['missing', {}],
			['null', { fields: null }],
		])('should request all fields when the fields are %s', (_, query) => {
			buildAst({ collection: 'articles', query }, { schema, access: null });

			expect(parseFields).toHaveBeenCalledWith(
				expect.objectContaining({ query: expect.objectContaining({ fields: ['*'] }) }),
				expect.anything(),
			);
		});

		test('should request the requested fields', () => {
			buildAst({ collection: 'articles', query: { fields: ['id', 'title'] } }, { schema, access: null });

			expect(parseFields).toHaveBeenCalledWith(
				expect.objectContaining({ query: expect.objectContaining({ fields: ['id', 'title'] }) }),
				expect.anything(),
			);
		});

		test('should deduplicate the requested fields', () => {
			buildAst({ collection: 'articles', query: { fields: ['id', 'title', 'id'] } }, { schema, access: null });

			expect(parseFields).toHaveBeenCalledWith(
				expect.objectContaining({ query: expect.objectContaining({ fields: ['id', 'title'] }) }),
				expect.anything(),
			);
		});

		test('should request no fields for aggregate queries', () => {
			buildAst(
				{ collection: 'articles', query: { fields: ['id'], aggregate: { count: ['*'] } } },
				{ schema, access: null },
			);

			expect(parseFields).toHaveBeenCalledWith(
				expect.objectContaining({ query: expect.objectContaining({ fields: [] }) }),
				expect.anything(),
			);
		});

		test('should ignore an empty aggregate', () => {
			buildAst({ collection: 'articles', query: { fields: ['id'], aggregate: {} } }, { schema, access: null });

			expect(parseFields).toHaveBeenCalledWith(
				expect.objectContaining({ query: expect.objectContaining({ fields: ['id'] }) }),
				expect.anything(),
			);
		});

		test('should request the group fields instead of the requested fields', () => {
			buildAst(
				{ collection: 'articles', query: { fields: ['id'], group: ['title', 'title'] } },
				{ schema, access: null },
			);

			expect(parseFields).toHaveBeenCalledWith(
				expect.objectContaining({ query: expect.objectContaining({ fields: ['title'] }) }),
				expect.anything(),
			);
		});

		test('should request the group fields of aggregate queries', () => {
			buildAst(
				{ collection: 'articles', query: { aggregate: { count: ['*'] }, group: ['title'] } },
				{ schema, access: null },
			);

			expect(parseFields).toHaveBeenCalledWith(
				expect.objectContaining({ query: expect.objectContaining({ fields: ['title'] }) }),
				expect.anything(),
			);
		});
	});

	describe('query', () => {
		test('should pass the deep query on to the fields', () => {
			const deep = { author: { _limit: 1 } };

			buildAst({ collection: 'articles', query: { fields: ['author.name'], deep } }, { schema, access: null });

			expect(parseFields).toHaveBeenCalledWith(
				expect.objectContaining({ query: expect.objectContaining({ deep: deep }) }),
				expect.anything(),
			);
		});

		test.each([
			['missing', {}],
			['null', { deep: null }],
		])('should pass an empty deep query when the deep query is %s', (_, query) => {
			buildAst({ collection: 'articles', query }, { schema, access: null });

			expect(parseFields).toHaveBeenCalledWith(
				expect.objectContaining({ query: expect.objectContaining({ deep: {} }) }),
				expect.anything(),
			);
		});

		test('should remove the fields and deep query from the query of the root node', () => {
			const ast = buildAst(
				{ collection: 'articles', query: { fields: ['id'], deep: { author: { _limit: 1 } } } },
				{ schema, access: null },
			);

			expect(ast.query).not.toHaveProperty('fields');
			expect(ast.query).not.toHaveProperty('deep');
		});

		test('should keep the other query parameters on the root node and pass them on to the fields', () => {
			const query = { filter: { id: { _eq: 1 } }, limit: 10, alias: { heading: 'title' } };

			const ast = buildAst({ collection: 'articles', query: { fields: ['id'], ...query } }, { schema, access: null });

			expect(ast.query).toMatchObject(query);

			expect(parseFields).toHaveBeenCalledWith(
				expect.objectContaining({ query: expect.objectContaining(query) }),
				expect.anything(),
			);
		});

		test('should not mutate the given query', () => {
			const query: Query = { fields: ['id', 'id'], deep: { author: { _limit: 1 } }, aggregate: { count: ['*'] } };
			const original = structuredClone(query);

			buildAst({ collection: 'articles', query }, { schema, access: null });

			expect(query).toEqual(original);
		});
	});

	describe('sort', () => {
		test('should sort with getSort', () => {
			const ast = buildAst({ collection: 'articles', query: { fields: ['id'] } }, { schema, access: null });

			expect(getSort).toHaveBeenCalledWith(
				{ collection: 'articles', query: ast.query, versioned: false },
				{ schema, access: null },
			);

			expect(ast.query.sort).toEqual(['sort']);
		});

		test.each([
			['without a requested sort', {}],
			['with a requested sort', { sort: ['title'] }],
			['with an empty group', { group: [] }],
		])('should drop the sort of aggregate queries without a group %s', (_, query) => {
			const ast = buildAst(
				{ collection: 'articles', query: { aggregate: { count: ['*'] }, ...query } },
				{ schema, access: null },
			);

			expect(getSort).not.toHaveBeenCalled();
			expect(ast.query).not.toHaveProperty('sort');
		});

		test('should sort grouped aggregate queries', () => {
			const ast = buildAst(
				{ collection: 'articles', query: { aggregate: { count: ['*'] }, group: ['title'] } },
				{ schema, access: null },
			);

			expect(ast.query.sort).toEqual(['sort']);
		});
	});

	describe('versioned', () => {
		test.each([null, false])('should not read versions when version is %s', (version) => {
			const ast = buildAst({ collection: 'articles', query: { fields: ['id'], version } }, { schema, access: null });

			expect(ast.versioned).toBe(false);
			expect(parseFields).toHaveBeenCalledWith(expect.objectContaining({ versioned: false }), { schema, access: null });
		});

		test('should read versions and remove the version parameter from the query', () => {
			const ast = buildAst(
				{ collection: 'articles', query: { fields: ['id'], version: true } },
				{ schema, access: null },
			);

			expect(ast.versioned).toBe(true);
			expect(ast.query).not.toHaveProperty('version');

			expect(parseFields).toHaveBeenCalledWith(
				expect.objectContaining({ query: expect.not.objectContaining({ version: expect.anything() }) }),
				expect.anything(),
			);

			expect(parseFields).toHaveBeenCalledWith(expect.objectContaining({ versioned: true }), { schema, access: null });
			expect(getSort).toHaveBeenCalledWith(expect.objectContaining({ versioned: true }), { schema, access: null });
		});

		test.each(['categories', 'missing'])('should forbid reading versions of %s', (collection) => {
			expect(() => buildAst({ collection, query: { version: true } }, { schema, access: null })).toThrow(
				`You don't have permission to access collection "${collection}" or it does not exist. Queried in root.`,
			);
		});
	});
});
