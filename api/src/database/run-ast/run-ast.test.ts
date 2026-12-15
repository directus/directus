import { SchemaBuilder } from '@directus/schema-builder';
import type { Item } from '@directus/types';
import type { Knex } from 'knex';
import { knex } from 'knex';
import { pick } from 'lodash-es';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { toRule } from '../../__utils__/access.js';
import type { Access } from '../../permissions/types.js';
import type { A2MNode, AST, FieldNode, FunctionFieldNode, M2ONode, O2MNode, ValidatedAST } from '../../types/ast.js';
import { getDBQuery } from './lib/get-db-query.js';
import { runAst } from './run-ast.js';
import { getNodeAlias } from './utils/get-field-alias.js';

vi.mock('@directus/env', async () => {
	const { mockUseEnv } = await import('../../test-utils/env.js');
	return mockUseEnv({ RELATIONAL_BATCH_SIZE: 2 });
});

vi.mock('./lib/get-db-query.js');

const schema = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('featured').boolean();
		c.field('metadata').json();
		c.field('author').m2o('authors');
		c.field('comments').o2m('comments', 'article');
		c.field('collection').string();
		c.field('item').a2o(['authors', 'comments']);
	})
	.collection('authors', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.collection('comments', (c) => {
		c.field('id').id();
		c.field('text').string();
		c.field('article').integer();
	})
	.build();

// A dialect whose driver returns json function results as strings
const db = knex({ client: 'sqlite3', useNullAsDefault: true });

afterEach(() => {
	vi.clearAllMocks();
});

/**
 * Lets `getDBQuery` read from these tables like the database would: the selected columns of the rows matching the
 * `_in` filters of nested reads, within the limit and offset of the query. Aggregates and the access flags of o2m
 * fields are taken from the rows as they are, since the database computes them.
 */
function database(tables: Record<string, Item[]>) {
	vi.mocked(getDBQuery).mockImplementation(({ table, fieldNodes, o2mNodes, query }) => {
		let rows = tables[table] ?? [];

		for (const [field, condition] of Object.entries(query.filter ?? {})) {
			const keys = (condition as { _in: unknown[] })._in.map(String);
			rows = rows.filter((row) => keys.includes(String(row[field])));
		}

		const offset = query.offset ?? 0;
		const limit = query.limit ?? -1;
		rows = rows.slice(offset, limit === -1 ? undefined : offset + limit);

		const columns = [
			...[...fieldNodes, ...o2mNodes.filter(({ whenCase }) => whenCase.length > 0)].map(getNodeAlias),
			...Object.entries(query.aggregate ?? {}).flatMap(([operation, fields]) =>
				fields.map((field) => (field === '*' ? operation : `${operation}->${field}`)),
			),
		];

		return Promise.resolve(rows.map((row) => pick(row, columns))) as unknown as Knex.QueryBuilder;
	});
}

/** The queries the table was read with */
function queries(table: string) {
	return vi
		.mocked(getDBQuery)
		.mock.calls.filter(([options]) => options.table === table)
		.map(([options]) => options.query);
}

function read(ast: AST, options: { stripNonRequested?: boolean; access?: Access } = {}) {
	return runAst(
		ast as ValidatedAST,
		{ ...(options.stripNonRequested !== undefined && { stripNonRequested: options.stripNonRequested }) },
		{ schema, knex: db, access: options.access ?? null, accountability: null },
	);
}

function relation(collection: string, field: string) {
	return schema.relations.find((relation) => relation.collection === collection && relation.field === field)!;
}

function field(name: string, fieldKey = name): FieldNode {
	return { type: 'field', name, fieldKey, alias: fieldKey !== name, whenCase: [] };
}

function functionField(name: string): FunctionFieldNode {
	return {
		type: 'functionField',
		name,
		fieldKey: name,
		query: {},
		relatedCollection: 'articles',
		whenCase: [],
		cases: [],
	};
}

function root(children: AST['children'], overrides: Partial<AST> = {}): AST {
	return { type: 'root', name: 'articles', children, query: {}, cases: [], versioned: false, ...overrides };
}

function m2o(collection: string, fieldKey: string, children: M2ONode['children'], overrides: Partial<M2ONode> = {}) {
	const fieldRelation = relation(collection, fieldKey);

	return {
		type: 'm2o',
		name: fieldRelation.related_collection!,
		fieldKey,
		parentKey: 'id',
		relatedKey: 'id',
		relation: fieldRelation,
		children,
		query: {},
		whenCase: [],
		cases: [],
		versioned: false,
		...overrides,
	} satisfies M2ONode;
}

function comments(children: O2MNode['children'], overrides: Partial<O2MNode> = {}) {
	return {
		type: 'o2m',
		name: 'comments',
		fieldKey: 'comments',
		parentKey: 'id',
		relatedKey: 'id',
		relation: relation('comments', 'article'),
		children,
		query: { sort: ['id'] },
		whenCase: [],
		cases: [],
		versioned: false,
		...overrides,
	} satisfies O2MNode;
}

function item(children: A2MNode['children'], overrides: Partial<A2MNode> = {}) {
	return {
		type: 'a2o',
		names: Object.keys(children),
		fieldKey: 'item',
		parentKey: 'id',
		relatedKey: { authors: 'id', comments: 'id' },
		relation: relation('articles', 'item'),
		children,
		query: Object.fromEntries(Object.keys(children).map((collection) => [collection, {}])),
		whenCase: [],
		cases: {},
		versioned: false,
		...overrides,
	} satisfies A2MNode;
}

describe('runAst', () => {
	test('reads the requested fields of the items', async () => {
		database({
			articles: [
				{ id: 1, title: 'Hello', collection: 'authors' },
				{ id: 2, title: 'World', collection: 'authors' },
			],
		});

		expect(await read(root([field('id'), field('title')]))).toEqual([
			{ id: 1, title: 'Hello' },
			{ id: 2, title: 'World' },
		]);
	});

	test('returns no items if none are found', async () => {
		database({ articles: [], authors: [{ id: 10, name: 'Ada' }] });

		expect(await read(root([field('id'), m2o('articles', 'author', [field('name')])]))).toEqual([]);
		expect(queries('authors')).toEqual([]);
	});

	test('runs the items through the payload transforms', async () => {
		database({
			articles: [
				{ id: 1, featured: 1 },
				{ id: 2, featured: '0' },
			],
		});

		expect(await read(root([field('id'), field('featured')]))).toEqual([
			{ id: 1, featured: true },
			{ id: 2, featured: false },
		]);
	});

	test('transforms aliased fields like the field they alias', async () => {
		database({ articles: [{ id: 1, is_featured: 1 }] });

		const ast = root([field('id'), field('featured', 'is_featured')], {
			query: { alias: { is_featured: 'featured' } },
		});

		expect(await read(ast)).toEqual([{ id: 1, is_featured: true }]);
	});

	test('parses the results of json function fields', async () => {
		database({ articles: [{ id: 1, metadata_color_json: '{"r":255}' }] });

		expect(await read(root([field('id'), functionField('json(metadata, color)')]))).toEqual([
			{ id: 1, metadata_color_json: { r: 255 } },
		]);
	});

	test('returns the aggregates of each group', async () => {
		database({
			articles: [
				{ author: 10, count: 2, 'max->id': 3 },
				{ author: 11, count: 1, 'max->id': 2 },
			],
		});

		const ast = root([field('author')], { query: { aggregate: { count: ['*'], max: ['id'] }, group: ['author'] } });

		expect(await read(ast)).toEqual([
			{ author: 10, count: 2, max: { id: 3 } },
			{ author: 11, count: 1, max: { id: 2 } },
		]);
	});

	test('reads every level with the read permissions of the user', async () => {
		const access: Access<'update'> = {
			read: new Map([['articles', [toRule({ permissions: { title: { _eq: 'Hello' } }, fields: ['*'] })]]]),
			update: new Map(),
		};

		database({ articles: [{ id: 1, author: 10 }], authors: [{ id: 10 }] });

		await read(root([field('id'), m2o('articles', 'author', [field('id')])]), { access });

		expect(getDBQuery).toHaveBeenCalledTimes(2);

		for (const [options] of vi.mocked(getDBQuery).mock.calls) {
			expect(options.rules).toBe(access.read);
		}
	});

	test('reads every level with its own cases', async () => {
		database({
			articles: [{ id: 1, author: 10, collection: 'authors', item: '10' }],
			authors: [{ id: 10 }],
		});

		const ast = root(
			[
				field('id'),
				m2o('articles', 'author', [field('id')], { cases: [{ name: { _eq: 'Ada' } }] }),
				item({ authors: [field('id')], comments: [field('id')] }, { cases: { authors: [{ name: { _eq: 'Grace' } }] } }),
			],
			{ cases: [{ title: { _eq: 'Hello' } }] },
		);

		await read(ast);

		expect(vi.mocked(getDBQuery).mock.calls.map(([{ table, cases }]) => ({ table, cases }))).toEqual([
			{ table: 'articles', cases: [{ title: { _eq: 'Hello' } }] },
			{ table: 'authors', cases: [{ name: { _eq: 'Ada' } }] },
			{ table: 'authors', cases: [{ name: { _eq: 'Grace' } }] },
			{ table: 'comments', cases: [] },
		]);
	});

	test('reads the relations of nested items', async () => {
		database({
			articles: [
				{ id: 1, title: 'Hello' },
				{ id: 2, title: 'World' },
			],
			comments: [
				{ id: 1, text: 'First', article: 1 },
				{ id: 2, text: 'Second', article: 2 },
			],
		});

		const ast = root([field('id'), comments([field('id'), m2o('comments', 'article', [field('title')])])]);

		expect(await read(ast)).toEqual([
			{ id: 1, comments: [{ id: 1, article: { title: 'Hello' } }] },
			{ id: 2, comments: [{ id: 2, article: { title: 'World' } }] },
		]);
	});

	describe('m2o', () => {
		const tables = {
			articles: [
				{ id: 1, author: 10 },
				{ id: 2, author: 11 },
				{ id: 3, author: 10 },
				{ id: 4, author: null },
			],
			authors: [
				{ id: 10, name: 'Ada' },
				{ id: 11, name: 'Grace' },
				{ id: 12, name: 'Linus' },
			],
		};

		const ast = root([field('id'), m2o('articles', 'author', [field('id'), field('name')])]);

		test('merges the related items into their parents', async () => {
			database(tables);

			expect(await read(ast)).toEqual([
				{ id: 1, author: { id: 10, name: 'Ada' } },
				{ id: 2, author: { id: 11, name: 'Grace' } },
				{ id: 3, author: { id: 10, name: 'Ada' } },
				{ id: 4, author: null },
			]);
		});

		test('reads the related items of all parents at once', async () => {
			database(tables);

			await read(ast);

			expect(queries('authors')).toEqual([{ filter: { id: { _in: [10, 11] } }, limit: -1 }]);
		});
	});

	describe('o2m', () => {
		const tables = {
			articles: [{ id: 1 }, { id: 2 }, { id: 3 }],
			comments: [
				{ id: 1, text: 'First', article: 1 },
				{ id: 2, text: 'Second', article: 2 },
				{ id: 3, text: 'Third', article: 1 },
				{ id: 4, text: 'Fourth', article: null },
			],
		};

		test('merges all related items into their parents', async () => {
			database(tables);

			expect(await read(root([field('id'), comments([field('id'), field('text')])]))).toEqual([
				{
					id: 1,
					comments: [
						{ id: 1, text: 'First' },
						{ id: 3, text: 'Third' },
					],
				},
				{ id: 2, comments: [{ id: 2, text: 'Second' }] },
				{ id: 3, comments: [] },
			]);
		});

		test('reads the related items in batches', async () => {
			database(tables);

			await read(root([field('id'), comments([field('id')])]));

			expect(queries('comments')).toEqual([
				{ sort: ['id'], filter: { article: { _in: [1, 2, 3] } }, limit: 2, offset: 0, page: null },
				{ sort: ['id'], filter: { article: { _in: [1, 2, 3] } }, limit: 2, offset: 2, page: null },
			]);
		});

		test('sorts the related items of each parent', async () => {
			database(tables);

			expect(await read(root([field('id'), comments([field('id')], { query: { sort: ['-id'] } })]))).toEqual([
				{ id: 1, comments: [{ id: 3 }, { id: 1 }] },
				{ id: 2, comments: [{ id: 2 }] },
				{ id: 3, comments: [] },
			]);
		});

		test('limits the related items of each parent', async () => {
			database(tables);

			expect(await read(root([field('id'), comments([field('id')], { query: { sort: ['id'], limit: 1 } })]))).toEqual([
				{ id: 1, comments: [{ id: 1 }] },
				{ id: 2, comments: [{ id: 2 }] },
				{ id: 3, comments: [] },
			]);
		});

		test('nulls the related items of parents the field is not allowed on', async () => {
			database({
				articles: [
					{ id: 1, comments: 1 },
					{ id: 2, comments: 0 },
				],
				comments: tables.comments,
			});

			const ast = root([field('id'), comments([field('id'), field('text')], { whenCase: [0] })], {
				cases: [{ title: { _eq: 'Hello' } }],
			});

			expect(await read(ast)).toEqual([
				{
					id: 1,
					comments: [
						{ id: 1, text: 'First' },
						{ id: 3, text: 'Third' },
					],
				},
				{ id: 2, comments: null },
			]);
		});
	});

	describe('a2o', () => {
		const tables = {
			articles: [
				{ id: 1, collection: 'authors', item: '10' },
				{ id: 2, collection: 'comments', item: '10' },
				{ id: 3, collection: 'authors', item: '11' },
			],
			authors: [
				{ id: 10, name: 'Ada' },
				{ id: 11, name: 'Grace' },
				{ id: 12, name: 'Linus' },
			],
			comments: [
				{ id: 10, text: 'First' },
				{ id: 11, text: 'Second' },
			],
		};

		const ast = root([
			field('id'),
			field('collection'),
			item({ authors: [field('id'), field('name')], comments: [field('id'), field('text')] }),
		]);

		test('merges the items of every related collection into their parents', async () => {
			database(tables);

			expect(await read(ast)).toEqual([
				{ id: 1, collection: 'authors', item: { id: 10, name: 'Ada' } },
				{ id: 2, collection: 'comments', item: { id: 10, text: 'First' } },
				{ id: 3, collection: 'authors', item: { id: 11, name: 'Grace' } },
			]);
		});

		test('reads only the related items of each collection', async () => {
			database(tables);

			await read(ast);

			expect(queries('authors')).toEqual([{ filter: { id: { _in: ['10', '11'] } }, limit: 2 }]);
			expect(queries('comments')).toEqual([{ filter: { id: { _in: ['10'] } }, limit: 1 }]);
		});

		test('nulls the items of collections that are not read', async () => {
			database(tables);

			const ast = root([field('id'), field('collection'), item({ authors: [field('id'), field('name')] })]);

			expect(await read(ast)).toEqual([
				{ id: 1, collection: 'authors', item: { id: 10, name: 'Ada' } },
				{ id: 2, collection: 'comments', item: null },
				{ id: 3, collection: 'authors', item: { id: 11, name: 'Grace' } },
			]);
		});
	});

	describe('stripNonRequested', () => {
		const ast = root([field('title'), m2o('articles', 'author', [field('name')])]);

		const tables = {
			articles: [{ id: 1, title: 'Hello', featured: 1, author: 10 }],
			authors: [{ id: 10, name: 'Ada' }],
		};

		test('strips the fields only read to merge nested items', async () => {
			database(tables);

			expect(await read(ast)).toEqual([{ title: 'Hello', author: { name: 'Ada' } }]);
		});

		test('keeps them when disabled', async () => {
			database(tables);

			expect(await read(ast, { stripNonRequested: false })).toEqual([
				{ id: 1, title: 'Hello', author: { id: 10, name: 'Ada' } },
			]);
		});
	});
});
