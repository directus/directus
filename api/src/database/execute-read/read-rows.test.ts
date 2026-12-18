import type { DeepQuery, Filter, Item, Permission, Query } from '@directus/types';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createDefaultAccountability } from '../../permissions/utils/create-default-accountability.js';
import { rulesFrom, schema } from '../../test-utils/build-ast.js';
import { createReadDatabase } from '../../test-utils/read-database.js';
import { buildAst } from '../build-ast/build-ast.js';
import { planRead } from '../plan-read/plan-read.js';
import { executePlan } from './execute-plan.js';

const seed: Record<string, Item[]> = {
	users: [
		{ id: 1, name: 'ada', password: 'secret' },
		{ id: 2, name: 'bob', password: null },
		{ id: 3, name: null, password: 'hidden' },
	],
	articles: [
		{
			id: 1,
			title: 'alpha',
			status: 'published',
			rating: 5,
			published_on: new Date(2024, 0, 15).getTime(),
			body: 'a body',
			data: '{"a":{"b":1}}',
			uid: '5d3b6f5e-2c1a-4b8e-9f0a-1c2d3e4f5a6b',
			author: 1,
			item: '1',
			collection: 'pages',
		},
		{
			id: 2,
			title: 'beta',
			status: 'draft',
			rating: 3,
			published_on: new Date(2023, 5, 1).getTime(),
			data: '{"a":{"b":2}}',
			author: 1,
			item: '1',
			collection: 'headings',
		},
		{ id: 3, title: 'gamma', status: 'published', rating: null, author: 99, item: '2', collection: 'archive' },
		{ id: 4, title: null, status: 'published', rating: 1, author: null, item: null, collection: null },
		{ id: 5, title: 'alpha', status: 'draft', rating: 4, author: 2, item: '2', collection: 'pages', data: '[1,2]' },
		{ id: 6, title: 'delta', status: 'published', rating: 2, author: 3, item: '99', collection: 'pages' },
		{ id: 7, title: 'epsilon', status: 'archived', rating: 5, author: 2, item: '01', collection: 'pages' },
		{ id: 8, title: 'zeta', status: 'published', rating: null, author: 1, item: '2', collection: 'headings' },
	],
	comments: [
		{ id: 1, text: 'b', article: 1, data: '{"a":1}' },
		{ id: 2, text: 'a', article: 1 },
		{ id: 3, text: null, article: 1 },
		{ id: 4, text: 'a', article: 1, data: '{"a":2}' },
		{ id: 5, text: 'c', article: 1 },
		{ id: 6, text: 'x', article: 2 },
		{ id: 7, text: null, article: 2 },
		{ id: 8, text: 'x', article: 2 },
		{ id: 9, text: 'a', article: 3 },
		{ id: 10, text: 'b', article: 5 },
		{ id: 11, text: 'a', article: 5 },
		{ id: 12, text: null, article: 7 },
		{ id: 13, text: null, article: 7 },
		{ id: 14, text: 'd', article: 7 },
		{ id: 15, text: 'a', article: 7 },
		{ id: 16, text: 'orphan', article: null },
		{ id: 17, text: 'lost', article: 99 },
	],
	tags: [
		{ id: 1, name: 'red' },
		{ id: 2, name: 'green' },
		{ id: 3, name: 'blue' },
	],
	articles_tags_junction: [
		{ id: 1, articles_id: 1, tags_id: 1 },
		{ id: 2, articles_id: 1, tags_id: 2 },
		{ id: 3, articles_id: 2, tags_id: 1 },
		{ id: 4, articles_id: 5, tags_id: 3 },
		{ id: 5, articles_id: 5, tags_id: 2 },
		{ id: 6, articles_id: 7, tags_id: 1 },
		{ id: 7, articles_id: 3, tags_id: null },
	],
	pages: [
		{ id: 1, title: 'a page' },
		{ id: 2, title: 'other' },
		{ id: 3, title: null },
	],
	headings: [
		{ id: 1, title: 'heading one' },
		{ id: 2, title: 'heading two' },
	],
	archive: [
		{ id: 1, title: 'archived' },
		{ id: 2, title: 'old' },
	],
	sorted: [
		{ id: 1, name: 'c', sort: 3 },
		{ id: 2, name: 'a', sort: 1 },
		{ id: 3, name: 'b', sort: 2 },
		{ id: 4, name: 'd', sort: null },
	],
	underscored: [
		{ _id: 1, name: 'u1' },
		{ _id: 2, name: 'u2' },
	],
	categories: [
		{ id: 1, name: 'root', parent: null },
		{ id: 2, name: 'child a', parent: 1 },
		{ id: 3, name: 'child b', parent: 1 },
		{ id: 4, name: 'grandchild', parent: 2 },
		{ id: 5, name: 'other root', parent: null },
	],
};

const itemRule = { status: { _eq: 'published' } };

const fieldRules: Partial<Permission>[] = [
	{ collection: 'articles', permissions: itemRule, fields: ['title', 'comments'] },
	{ collection: 'articles', permissions: {}, fields: ['id', 'author'] },
	{ collection: 'comments' },
	{ collection: 'users' },
];

const fieldSplits: Partial<Permission>[] = Object.entries({
	articles: itemRule,
	users: { name: { _nnull: true } },
	comments: { text: { _nnull: true } },
	pages: { title: { _nnull: true } },
	headings: {},
	tags: {},
	articles_tags_junction: {},
}).flatMap(([collection, permissions]) => [
	{ collection, policy: 'p1', fields: ['id'] },
	{ collection, policy: 'p2', permissions, fields: ['*'] },
]);

describe('executePlan', () => {
	let db: Knex;

	beforeAll(async () => {
		db = await createReadDatabase(seed);
	});

	afterAll(async () => {
		await db.destroy();
	});

	const read = (collection: string, query: Query, rows: Partial<Permission>[] | null, stripNonRequested = true) => {
		const ast = buildAst({ collection, query }, { schema, rules: rows ? rulesFrom(rows) : null });

		return executePlan(planRead(ast), {
			knex: db,
			schema,
			accountability: rows ? createDefaultAccountability() : null,
			stripNonRequested,
		});
	};

	const ids = async (collection: string, query: Query, rows: Partial<Permission>[] | null) => {
		const result = await read(collection, { fields: ['id'], ...query }, rows);
		return result.map(({ id }) => id);
	};

	test('should only search a field on the rows a * rule grants it', async () => {
		const rows: Partial<Permission>[] = [
			{ collection: 'articles', permissions: {}, fields: ['id', 'status'] },
			{ collection: 'articles', permissions: itemRule, fields: ['*'] },
		];

		expect(await ids('articles', { search: 'beta' }, rows)).toEqual([]);
		expect(await ids('articles', { search: 'alpha' }, rows)).toEqual([1]);
	});

	test('should only filter and count through related rows the rules allow', async () => {
		const rows: Partial<Permission>[] = [
			{ collection: 'articles' },
			{ collection: 'users', permissions: { name: { _eq: 'ada' } } },
			{ collection: 'comments', permissions: { text: { _eq: 'x' } } },
		];

		expect(await ids('articles', { filter: { author: { name: { _eq: 'bob' } } } }, rows)).toEqual([]);
		expect(await ids('articles', { filter: { author: { name: { _eq: 'ada' } } } }, rows)).toEqual([1, 2, 8]);
		expect(await ids('articles', { filter: { comments: { _nnull: true } } }, rows)).toEqual([2]);
	});

	test('should only match the related rows of an alias field where it can be read', async () => {
		const some = (text: string) => ({ comments: { _some: { text: { _eq: text } } } });
		const none = (text: string) => ({ comments: { _none: { text: { _eq: text } } } });

		expect(await ids('articles', { filter: some('x') }, fieldRules)).toEqual([]);
		expect(await ids('articles', { filter: some('a') }, fieldRules)).toEqual([1, 3]);
		expect(await ids('articles', { filter: none('a') }, fieldRules)).toEqual([2, 4, 5, 6, 7, 8]);

		expect(await ids('articles', { filter: some('x') }, null)).toEqual([2]);
		expect(await ids('articles', { filter: some('a') }, null)).toEqual([1, 3, 5, 7]);
		expect(await ids('articles', { filter: none('a') }, null)).toEqual([2, 4, 6, 8]);
	});

	test('should only follow a $FOLLOW through the rows that can read its link', async () => {
		const rows: Partial<Permission>[] = [
			{ collection: 'articles' },
			{ collection: 'comments', fields: ['id', 'text'] },
			{ collection: 'comments', permissions: { text: { _eq: 'x' } }, fields: ['article'] },
		];

		const some = { '$FOLLOW(comments, article)': { _some: { id: { _nnull: true } } } };
		const through = { '$FOLLOW(comments, article)': { text: { _eq: 'a' } } };

		expect(await ids('articles', { filter: some }, rows)).toEqual([2]);
		expect(await ids('articles', { filter: through }, rows)).toEqual([]);

		expect(await ids('articles', { filter: some }, null)).toEqual([1, 2, 3, 5, 7]);
		expect(await ids('articles', { filter: through }, null)).toEqual([1, 3, 5, 7]);
	});

	test('should only read an a2o where its collection field can be read too', async () => {
		const rows: Partial<Permission>[] = [
			{ collection: 'articles', fields: ['id', 'item'] },
			{ collection: 'articles', permissions: itemRule, fields: ['item', 'collection'] },
			{ collection: 'pages' },
			{ collection: 'headings' },
		];

		const query = { fields: ['id', 'item:pages.title'], filter: { id: { _in: [1, 5] } } };
		const filter = { 'item:pages': { title: { _eq: 'other' } } };

		expect(await read('articles', query, rows)).toEqual([
			{ id: 1, item: { title: 'a page' } },
			{ id: 5, item: null },
		]);

		expect(await ids('articles', { filter }, rows)).toEqual([]);

		expect(await read('articles', query, null)).toEqual([
			{ id: 1, item: { title: 'a page' } },
			{ id: 5, item: { title: 'other' } },
		]);

		expect(await ids('articles', { filter }, null)).toEqual([5]);
	});

	test('should only sort by related rows the rules allow', async () => {
		const rows: Partial<Permission>[] = [
			{ collection: 'articles' },
			{ collection: 'users', permissions: { name: { _eq: 'ada' } } },
			{ collection: 'comments', permissions: { text: { _eq: 'x' } } },
		];

		expect(await ids('articles', { sort: ['-author.name', 'id'] }, rows)).toEqual([1, 2, 8, 3, 4, 5, 6, 7]);
		expect(await ids('articles', { sort: ['-comments.text', 'id'] }, rows)).toEqual([2, 1, 3, 4, 5, 6, 7, 8]);
	});

	test('should only follow $FOLLOW to related rows the rules allow', async () => {
		const rows: Partial<Permission>[] = [{ collection: 'users' }, { collection: 'articles', permissions: itemRule }];
		const query = (title: string) => ({ filter: { '$FOLLOW(articles, author)': { title: { _eq: title } } } });

		expect(await ids('users', query('beta'), rows)).toEqual([]);
		expect(await ids('users', query('alpha'), rows)).toEqual([1]);
	});

	test('should filter on a field as null where the rules hide it', async () => {
		const rows: Partial<Permission>[] = [
			{ collection: 'articles', fields: ['id'] },
			{ collection: 'articles', permissions: itemRule, fields: ['*'] },
		];

		expect(await ids('articles', { filter: { title: { _eq: 'beta' } } }, rows)).toEqual([]);
		expect(await ids('articles', { filter: { title: { _eq: 'alpha' } } }, rows)).toEqual([1]);
		expect(await ids('articles', { filter: { title: { _null: true } } }, rows)).toEqual([2, 4, 5, 7]);
	});

	test('should only match a _json filter where the rules let the row read the field', async () => {
		const rows: Partial<Permission>[] = [
			{ collection: 'articles', fields: ['id'] },
			{ collection: 'articles', permissions: itemRule, fields: ['*'] },
		];

		const query = (b: number) => ({ filter: { data: { _json: { 'a.b': { _eq: b } } } } }) as Query;

		expect(await ids('articles', query(2), rows)).toEqual([]);
		expect(await ids('articles', query(1), rows)).toEqual([1]);
	});

	test('should sort a group descending by the values its rules show', async () => {
		const rows: Partial<Permission>[] = [
			{ collection: 'articles', permissions: { status: { _eq: 'draft' } }, fields: ['status'] },
			{ collection: 'articles', fields: ['id', 'rating'] },
		];

		const query: Query = { group: ['status', 'rating'], aggregate: { count: ['*'] }, sort: ['-status', 'rating'] };

		expect(await read('articles', query, rows)).toEqual([
			{ count: 1, status: 'draft', rating: 3 },
			{ count: 1, status: 'draft', rating: 4 },
			{ count: 2, status: null, rating: null },
			{ count: 1, status: null, rating: 1 },
			{ count: 1, status: null, rating: 2 },
			{ count: 2, status: null, rating: 5 },
		]);
	});

	test('should AND a deep filter on the link column with the parent keys', async () => {
		const rows: Partial<Permission>[] = [
			{ collection: 'articles' },
			{ collection: 'users' },
			{ collection: 'comments' },
			{ collection: 'pages' },
		];

		const o2m: Query = {
			fields: ['id', 'comments.id'],
			filter: { id: { _in: [1, 2] } },
			deep: { comments: { _filter: { article: { _in: [2] } } } },
		};

		const m2o: Query = {
			fields: ['id', 'author.name'],
			filter: { id: { _in: [1, 5] } },
			deep: { author: { _filter: { id: { _in: [1] } } } },
		};

		const a2o: Query = {
			fields: ['id', 'item:pages.title'],
			filter: { id: { _in: [5] } },
			deep: { 'item:pages': { _filter: { id: { _neq: 99 } } } },
		};

		expect(await read('articles', o2m, rows)).toEqual([
			{ id: 1, comments: [] },
			{ id: 2, comments: [{ id: 6 }, { id: 7 }, { id: 8 }] },
		]);

		expect(await read('articles', m2o, rows)).toEqual([
			{ id: 1, author: { name: 'ada' } },
			{ id: 5, author: null },
		]);

		expect(await read('articles', a2o, rows)).toEqual([{ id: 5, item: { title: 'other' } }]);
	});

	test('should only aggregate the rows of the rules that grant the aggregated field', async () => {
		const rows: Partial<Permission>[] = [
			{ collection: 'articles', permissions: itemRule, fields: ['*'] },
			{ collection: 'articles', permissions: { status: { _eq: 'draft' } }, fields: [] },
		];

		expect(await read('articles', { aggregate: { sum: ['rating'] } }, rows)).toEqual([{ sum: { rating: 8 } }]);
	});

	test('should not repeat rows through the o2m path of a rule next to {}', async () => {
		const rows: Partial<Permission>[] = [
			{ collection: 'articles', permissions: {}, fields: ['*'] },
			{ collection: 'articles', permissions: { comments: { text: { _eq: 'x' } } }, fields: ['*'] },
			{ collection: 'comments' },
		];

		expect(await read('articles', { aggregate: { sum: ['rating'] } }, rows)).toEqual([{ sum: { rating: 20 } }]);
	});

	describe('field rules', () => {
		test('should null a field on the rows its rules hide', async () => {
			expect(await read('articles', { fields: ['id', 'title'] }, fieldSplits)).toEqual([
				{ id: 1, title: 'alpha' },
				{ id: 2, title: null },
				{ id: 3, title: 'gamma' },
				{ id: 4, title: null },
				{ id: 5, title: null },
				{ id: 6, title: 'delta' },
				{ id: 7, title: null },
				{ id: 8, title: 'zeta' },
			]);
		});

		test('should null an m2o and an a2o on the rows their rules hide', async () => {
			const query = { fields: ['id', 'author.name', 'item.*'], filter: { id: { _in: [1, 2, 8] } } };

			expect(await read('articles', query, fieldSplits)).toEqual([
				{ id: 1, author: { name: 'ada' }, item: { id: 1, title: 'a page' } },
				{ id: 2, author: null, item: null },
				{ id: 8, author: { name: 'ada' }, item: { id: 2, title: 'heading two' } },
			]);
		});

		test('should null an o2m, an m2m and a count on the rows their rules hide', async () => {
			const query = {
				fields: ['id', 'comments.id', 'comments.text', 'tags.tags_id.name', 'count(comments)'],
				filter: { id: { _in: [1, 2, 3] } },
			};

			expect(await read('articles', query, fieldSplits)).toEqual([
				{
					id: 1,
					comments: [
						{ id: 1, text: 'b' },
						{ id: 2, text: 'a' },
						{ id: 3, text: null },
						{ id: 4, text: 'a' },
						{ id: 5, text: 'c' },
					],
					tags: [{ tags_id: { name: 'red' } }, { tags_id: { name: 'green' } }],
					comments_count: 5,
				},
				{ id: 2, comments: null, tags: null, comments_count: null },
				{ id: 3, comments: [{ id: 9, text: 'a' }], tags: [{ tags_id: null }], comments_count: 1 },
			]);
		});

		test('should null an m2o under an o2m on the rows its rules hide', async () => {
			const query = { fields: ['id', 'comments.id', 'comments.article.title'], filter: { id: { _in: [1, 2] } } };
			const article = { title: 'alpha' };

			expect(await read('articles', query, fieldSplits)).toEqual([
				{
					id: 1,
					comments: [
						{ id: 1, article },
						{ id: 2, article },
						{ id: 3, article: null },
						{ id: 4, article },
						{ id: 5, article },
					],
				},
				{ id: 2, comments: null },
			]);
		});

		test('should sort the items a to-many filter matches under field rules', async () => {
			const query = { fields: ['id', 'title'], filter: { comments: { text: { _eq: 'a' } } }, sort: ['-id'] };

			expect(await read('articles', query, fieldSplits)).toEqual([
				{ id: 3, title: 'gamma' },
				{ id: 1, title: 'alpha' },
			]);
		});

		test('should only apply the rules that grant a requested field', async () => {
			expect(await read('articles', { fields: ['comments.text'], filter: { id: { _eq: 1 } } }, fieldSplits)).toEqual([
				{ comments: [{ text: 'b' }, { text: 'a' }, { text: 'a' }, { text: 'c' }] },
			]);

			const rows: Partial<Permission>[] = [
				{ collection: 'articles', permissions: { status: { _eq: 'a' } }, fields: ['id', 'title'] },
				{ collection: 'articles', permissions: { rating: { _gt: 1 } }, fields: ['body'] },
			];

			expect(await read('articles', { fields: ['id', 'title'] }, rows)).toEqual([]);
		});

		test('should link an o2m to its parents where the rules hide their keys', async () => {
			const rows: Partial<Permission>[] = [
				{ collection: 'articles', permissions: itemRule, fields: ['id'] },
				{ collection: 'articles', permissions: {}, fields: ['title', 'comments'] },
				{ collection: 'comments' },
			];

			const query = { fields: ['title', 'comments.text'], filter: { title: { _in: ['beta', 'gamma'] } } };

			expect(await read('articles', query, rows)).toEqual([
				{ title: 'beta', comments: [{ text: 'x' }, { text: null }, { text: 'x' }] },
				{ title: 'gamma', comments: [{ text: 'a' }] },
			]);
		});

		test('should give an o2m only where its rules let the parent read it', async () => {
			const query = { fields: ['id', 'comments.text'], filter: { id: { _in: [1, 2, 4] } } };

			expect(await read('articles', query, fieldRules)).toEqual([
				{ id: 1, comments: [{ text: 'b' }, { text: 'a' }, { text: null }, { text: 'a' }, { text: 'c' }] },
				{ id: 2, comments: null },
				{ id: 4, comments: [] },
			]);
		});

		test('should keep the keys it added and drop the access flags without stripping', async () => {
			const query = { fields: ['id', 'author.name'], filter: { id: { _in: [1, 2] } } };

			expect(await read('articles', query, fieldSplits, false)).toEqual([
				{ id: 1, author: { name: 'ada', id: 1 } },
				{ id: 2, author: null },
			]);
		});

		test('should filter on a path only where the rules let each row read it', async () => {
			const byAuthor = { filter: { author: { name: { _nnull: true } } } };
			const byCount = { filter: { 'count(comments)': { _gt: 1 } } };

			expect(await ids('articles', byAuthor, null)).toEqual([1, 2, 5, 7, 8]);
			expect(await ids('articles', byAuthor, fieldSplits)).toEqual([1, 8]);
			expect(await ids('articles', byCount, null)).toEqual([1, 2, 5, 7]);
			expect(await ids('articles', byCount, fieldSplits)).toEqual([1]);
			expect(await ids('articles', { filter: { title: { _nnull: true } } }, fieldSplits)).toEqual([1, 3, 6, 8]);
		});

		test('should give each field on the rows of the policies that grant it', async () => {
			const rows: Partial<Permission>[] = [
				{ collection: 'articles', policy: 'p1', permissions: itemRule, fields: ['id', 'title'] },
				{
					collection: 'articles',
					policy: 'p2',
					permissions: { rating: { _gt: 3 } },
					fields: ['id', 'status', 'author'],
				},
				{ collection: 'users' },
			];

			expect(await read('articles', { fields: ['id', 'title', 'status', 'author.name'] }, rows)).toEqual([
				{ id: 1, title: 'alpha', status: 'published', author: { name: 'ada' } },
				{ id: 3, title: 'gamma', status: null, author: null },
				{ id: 4, title: null, status: null, author: null },
				{ id: 5, title: null, status: 'draft', author: { name: 'bob' } },
				{ id: 6, title: 'delta', status: null, author: null },
				{ id: 7, title: null, status: 'archived', author: { name: 'bob' } },
				{ id: 8, title: 'zeta', status: null, author: null },
			]);
		});

		test('should give the fields of a {} rule on every row next to an item rule', async () => {
			const rows: Partial<Permission>[] = [
				{ collection: 'articles', permissions: itemRule },
				{ collection: 'articles', permissions: {}, fields: ['id', 'title'] },
			];

			const query = { fields: ['id', 'title', 'status'], filter: { id: { _in: [1, 2] } } };

			expect(await read('articles', query, rows)).toEqual([
				{ id: 1, title: 'alpha', status: 'published' },
				{ id: 2, title: 'beta', status: null },
			]);
		});

		test("should read an o2m, a count and an a2o under the related collections' rules", async () => {
			const rows: Partial<Permission>[] = [
				{ collection: 'articles' },
				{ collection: 'comments', permissions: { text: { _nnull: true } }, fields: ['id', 'text'] },
				{ collection: 'pages', permissions: { title: { _contains: 'a' } } },
			];

			const query = {
				fields: ['id', 'comments.text', 'count(comments)', 'item:pages.title'],
				filter: { id: { _in: [1, 5, 7] } },
			};

			expect(await read('articles', query, rows)).toEqual([
				{
					id: 1,
					comments: [{ text: 'b' }, { text: 'a' }, { text: 'a' }, { text: 'c' }],
					comments_count: 4,
					item: { title: 'a page' },
				},
				{ id: 5, comments: [{ text: 'b' }, { text: 'a' }], comments_count: 2, item: null },
				{ id: 7, comments: [{ text: 'd' }, { text: 'a' }], comments_count: 2, item: { title: 'a page' } },
			]);
		});

		test("should check a rule's relations without the related collections' rules", async () => {
			const rule = (permissions: Filter) => [
				{ collection: 'articles', permissions },
				{ collection: 'users', permissions: { name: { _nnull: true } } },
				{ collection: 'comments', permissions: { text: { _nnull: true } } },
			];

			expect(await ids('articles', {}, rule({ 'count(comments)': { _gt: 2 } }))).toEqual([1, 2, 7]);
			expect(await ids('articles', {}, rule({ author: { name: { _eq: 'ada' } } }))).toEqual([1, 2, 8]);
		});

		test('should leave out a relation whose collection has no rules', async () => {
			const rows: Partial<Permission>[] = [{ collection: 'articles' }, { collection: 'users' }];
			const query = { fields: ['title', 'comments.text', 'author.name'], filter: { id: { _in: [1, 3] } } };

			expect(await read('articles', query, rows)).toEqual([
				{ title: 'alpha', author: { name: 'ada' } },
				{ title: 'gamma', author: null },
			]);
		});
	});

	describe('relations', () => {
		test('should collapse a relation without requested fields to its keys', async () => {
			expect(await read('articles', { fields: ['id', 'comments'], filter: { id: { _in: [1, 4] } } }, null)).toEqual([
				{ id: 1, comments: [1, 2, 3, 4, 5] },
				{ id: 4, comments: [] },
			]);

			expect(
				await read('articles', { fields: ['id', 'item:pages'], filter: { id: { _in: [1, 5, 6] } } }, null),
			).toEqual([
				{ id: 1, item: 1 },
				{ id: 5, item: 2 },
				{ id: 6, item: null },
			]);

			expect(await read('articles', { fields: [], filter: { id: { _in: [1, 2] } } }, null)).toEqual([1, 2]);
		});

		test('should give the keys of the relations * reads next to a requested relation', async () => {
			expect(await read('articles', { fields: ['*', 'author.name'], filter: { id: { _eq: 5 } } }, null)).toEqual([
				{
					id: 5,
					title: 'alpha',
					status: 'draft',
					rating: 4,
					published_on: null,
					body: null,
					data: '[1,2]',
					uid: null,
					author: { name: 'bob' },
					comments: [10, 11],
					tags: [4, 5],
					item: '2',
					collection: 'pages',
				},
			]);
		});

		test('should merge an a2o from each of its collections', async () => {
			expect(await read('articles', { fields: ['id', 'item.*'] }, null)).toEqual([
				{ id: 1, item: { id: 1, title: 'a page' } },
				{ id: 2, item: { id: 1, title: 'heading one' } },
				{ id: 3, item: null },
				{ id: 4, item: null },
				{ id: 5, item: { id: 2, title: 'other' } },
				{ id: 6, item: null },
				{ id: 7, item: { id: 1, title: 'a page' } },
				{ id: 8, item: { id: 2, title: 'heading two' } },
			]);
		});

		test('should null an a2o without a readable collection', async () => {
			const result = await read('articles', { fields: ['id', 'item.*'], filter: { id: { _in: [1, 2] } } }, [
				{ collection: 'articles' },
			]);

			expect(result).toEqual([
				{ id: 1, item: null },
				{ id: 2, item: null },
			]);
		});

		test('should nest an a2o under an m2o', async () => {
			const query = {
				fields: ['id', 'article.item:pages.title', 'article.item:headings.id'],
				filter: { id: { _in: [1, 6, 9, 16] } },
			};

			expect(await read('comments', query, null)).toEqual([
				{ id: 1, article: { item: { title: 'a page' } } },
				{ id: 6, article: { item: { id: 1 } } },
				{ id: 9, article: { item: null } },
				{ id: 16, article: null },
			]);
		});

		test('should nest an m2o back to the parent under an o2m', async () => {
			const query = { fields: ['id', 'comments.article.title'], filter: { id: { _in: [2, 4] } } };

			expect(await read('articles', query, null)).toEqual([
				{
					id: 2,
					comments: [{ article: { title: 'beta' } }, { article: { title: 'beta' } }, { article: { title: 'beta' } }],
				},
				{ id: 4, comments: [] },
			]);
		});

		test('should read a self-referencing o2m and m2o', async () => {
			const query = { fields: ['id', 'parent.name', 'children.name', 'children.children.id'] };

			expect(await read('categories', query, null)).toEqual([
				{
					id: 1,
					parent: null,
					children: [
						{ name: 'child a', children: [{ id: 4 }] },
						{ name: 'child b', children: [] },
					],
				},
				{ id: 2, parent: { name: 'root' }, children: [{ name: 'grandchild', children: [] }] },
				{ id: 3, parent: { name: 'root' }, children: [] },
				{ id: 4, parent: { name: 'child a' }, children: [] },
				{ id: 5, parent: null, children: [] },
			]);
		});

		test('should read an m2m through its junction', async () => {
			const query = { fields: ['id', 'tags.tags_id.name'], filter: { id: { _in: [1, 3, 4] } } };

			expect(await read('articles', query, null)).toEqual([
				{ id: 1, tags: [{ tags_id: { name: 'red' } }, { tags_id: { name: 'green' } }] },
				{ id: 3, tags: [{ tags_id: null }] },
				{ id: 4, tags: [] },
			]);
		});

		test('should give an m2o requested next to its key as the related item', async () => {
			const query = { fields: ['id', 'author', 'author.name'], filter: { id: { _in: [1, 3, 4] } } };

			expect(await read('articles', query, null)).toEqual([
				{ id: 1, author: { name: 'ada' } },
				{ id: 3, author: null },
				{ id: 4, author: null },
			]);
		});

		test('should alias relations and the fields of their nodes', async () => {
			const filter = { id: { _in: [1, 2, 4] } };

			expect(await read('articles', { fields: ['a.name'], alias: { a: 'author' }, filter }, null)).toEqual([
				{ a: { name: 'ada' } },
				{ a: { name: 'ada' } },
				{ a: null },
			]);

			expect(await read('articles', { fields: ['id', 'i.*'], alias: { i: 'item' }, filter }, null)).toEqual([
				{ id: 1, i: { id: 1, title: 'a page' } },
				{ id: 2, i: { id: 1, title: 'heading one' } },
				{ id: 4, i: null },
			]);

			const deep = { author: { _alias: { n: 'name' } }, comments: { _alias: { t: 'text' } } };

			expect(await read('articles', { fields: ['id', 'author.n', 'comments.t'], deep, filter }, null)).toEqual([
				{ id: 1, author: { n: 'ada' }, comments: [{ t: 'b' }, { t: 'a' }, { t: null }, { t: 'a' }, { t: 'c' }] },
				{ id: 2, author: { n: 'ada' }, comments: [{ t: 'x' }, { t: null }, { t: 'x' }] },
				{ id: 4, author: null, comments: [] },
			]);

			const a2o = { fields: ['id', 'item:pages.t'], deep: { 'item:pages': { _alias: { t: 'title' } } }, filter };

			expect(await read('articles', a2o, null)).toEqual([
				{ id: 1, item: { t: 'a page' } },
				{ id: 2, item: 1 },
				{ id: 4, item: null },
			]);
		});
	});

	describe('nested pagination', () => {
		const comments = (deep: DeepQuery, filter: Filter, fields = ['id', 'comments.id']) =>
			read('articles', { fields, filter, deep: { comments: deep } }, null);

		test('should page, offset and limit an o2m per parent', async () => {
			expect(await comments({ _limit: 2, _offset: 1, _page: 2 }, { id: { _in: [1, 2, 7] } })).toEqual([
				{ id: 1, comments: [{ id: 4 }, { id: 5 }] },
				{ id: 2, comments: [] },
				{ id: 7, comments: [{ id: 15 }] },
			]);

			expect(await comments({ _limit: -1, _offset: 1 }, { id: { _in: [1, 2] } })).toEqual([
				{ id: 1, comments: [{ id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }] },
				{ id: 2, comments: [{ id: 7 }, { id: 8 }] },
			]);
		});

		test('should sort an o2m per parent, nulls last', async () => {
			const filter = { id: { _in: [1, 7] } };
			const fields = ['id', 'comments.text'];

			expect(await comments({ _sort: ['text'] }, filter, fields)).toEqual([
				{ id: 1, comments: [{ text: 'a' }, { text: 'a' }, { text: 'b' }, { text: 'c' }, { text: null }] },
				{ id: 7, comments: [{ text: 'a' }, { text: 'd' }, { text: null }, { text: null }] },
			]);

			expect(await comments({ _sort: ['-text'], _limit: 3 }, filter, fields)).toEqual([
				{ id: 1, comments: [{ text: 'c' }, { text: 'b' }, { text: 'a' }] },
				{ id: 7, comments: [{ text: 'd' }, { text: 'a' }, { text: null }] },
			]);
		});

		test('should sort an o2m through an m2o', async () => {
			expect(await comments({ _sort: ['article.title', 'text'], _limit: 2 }, { id: { _in: [1, 2] } })).toEqual([
				{ id: 1, comments: [{ id: 3 }, { id: 2 }] },
				{ id: 2, comments: [{ id: 7 }, { id: 6 }] },
			]);
		});

		test('should page an o2m filtered through a to-many relation', async () => {
			const deep = { _filter: { article: { tags: { tags_id: { name: { _eq: 'red' } } } } }, _limit: 2, _offset: 1 };

			expect(await comments(deep, { id: { _in: [1, 2, 5] } })).toEqual([
				{ id: 1, comments: [{ id: 2 }, { id: 3 }] },
				{ id: 2, comments: [{ id: 7 }, { id: 8 }] },
				{ id: 5, comments: [] },
			]);
		});

		test('should page an o2m filtered through a to-many relation under field rules', async () => {
			const query = {
				fields: ['id', 'comments.id', 'comments.text', 'comments.article.title'],
				filter: { id: { _in: [1, 2] } },
				deep: {
					comments: {
						_filter: { article: { tags: { tags_id: { name: { _eq: 'red' } } } } },
						_sort: ['-id'],
						_limit: 3,
					},
				},
			};

			expect(await read('articles', query, fieldSplits)).toEqual([
				{
					id: 1,
					comments: [
						{ id: 5, text: 'c', article: { title: 'alpha' } },
						{ id: 4, text: 'a', article: { title: 'alpha' } },
						{ id: 2, text: 'a', article: { title: 'alpha' } },
					],
				},
				{ id: 2, comments: null },
			]);
		});

		test('should keep one row per item for an o2m sorted through a to-many relation', async () => {
			expect(await comments({ _sort: ['article.tags.tags_id'], _limit: 2 }, { id: { _in: [1, 2] } })).toEqual([
				{ id: 1, comments: [{ id: 1 }, { id: 2 }] },
				{ id: 2, comments: [{ id: 6 }, { id: 7 }] },
			]);
		});

		test('should page an o2m under its rules', async () => {
			const rows: Partial<Permission>[] = [
				{ collection: 'articles' },
				{ collection: 'comments', permissions: { text: { _nnull: true } } },
			];

			const query = {
				fields: ['id', 'comments.id'],
				filter: { id: { _in: [1, 2, 3] } },
				deep: { comments: { _limit: 1, _offset: 1 } },
			};

			expect(await read('articles', query, rows)).toEqual([
				{ id: 1, comments: [{ id: 2 }] },
				{ id: 2, comments: [{ id: 8 }] },
				{ id: 3, comments: [] },
			]);
		});

		test("should give an o2m's groups per parent", async () => {
			expect(await comments({ _group: ['text'] }, { id: { _in: [1, 2] } }, ['id', 'comments.text'])).toEqual([
				{ id: 1, comments: [{ text: 'a' }, { text: 'b' }, { text: 'c' }, { text: null }] },
				{ id: 2, comments: [{ text: 'x' }, { text: null }] },
			]);
		});

		test('should page a self-referencing o2m', async () => {
			const query = { fields: ['id', 'children.name'], deep: { children: { _limit: 1, _sort: ['-name'] } } };

			expect(await read('categories', query, null)).toEqual([
				{ id: 1, children: [{ name: 'child b' }] },
				{ id: 2, children: [{ name: 'grandchild' }] },
				{ id: 3, children: [] },
				{ id: 4, children: [] },
				{ id: 5, children: [] },
			]);
		});

		test("should page an m2o or an a2o collection across every parent's keys", async () => {
			const m2o = { fields: ['id', 'author.name'], filter: { id: { _in: [1, 5] } }, deep: { author: { _offset: 1 } } };

			expect(await read('articles', m2o, null)).toEqual([
				{ id: 1, author: null },
				{ id: 5, author: { name: 'bob' } },
			]);

			const a2o = {
				fields: ['id', 'item:pages.title', 'item:headings.title'],
				filter: { id: { _in: [1, 2, 5] } },
				deep: { 'item:pages': { _limit: 1, _page: 2 } },
			};

			expect(await read('articles', a2o, null)).toEqual([
				{ id: 1, item: null },
				{ id: 2, item: { title: 'heading one' } },
				{ id: 5, item: null },
			]);
		});
	});

	describe('relational filters', () => {
		test.each([
			{ type: 'o2m', collection: 'articles', field: 'comments', filter: { text: { _eq: 'a' } }, ids: [1, 3, 5, 7] },
			{
				type: 'm2m',
				collection: 'articles',
				field: 'tags',
				filter: { tags_id: { name: { _eq: 'red' } } },
				ids: [1, 2, 7],
			},
			{ type: 'o2a', collection: 'pages', field: '$FOLLOW(articles, item, collection)', filter: itemRule, ids: [1] },
		])('should match _some and _none on an $type', async ({ collection, field, filter, ids: some }) => {
			const all = await ids(collection, {}, null);
			const none = all.filter((id) => !some.includes(id));

			expect(await ids(collection, { filter: { [field]: { _some: filter } } }, null)).toEqual(some);
			expect(await ids(collection, { filter: { [field]: { _none: filter } } }, null)).toEqual(none);
			expect(await ids(collection, {}, [{ collection, permissions: { [field]: { _some: filter } } }])).toEqual(some);
			expect(await ids(collection, {}, [{ collection, permissions: { [field]: { _none: filter } } }])).toEqual(none);
		});

		test("should match _some and _none under the related collection's rules", async () => {
			const rows: Partial<Permission>[] = [
				{ collection: 'articles' },
				{ collection: 'comments', permissions: { article: { _neq: 1 } } },
			];

			const filter = (operator: string) => ({ filter: { comments: { [operator]: { text: { _eq: 'a' } } } } });

			expect(await ids('articles', filter('_some'), rows)).toEqual([3, 5, 7]);
			expect(await ids('articles', filter('_none'), rows)).toEqual([1, 2, 4, 6, 8]);
		});

		test('should filter through an o2a with $FOLLOW', async () => {
			const filter = { '$FOLLOW(articles, item, collection)': { status: { _eq: 'published' } } };

			expect(await ids('pages', { filter }, null)).toEqual([1]);

			const twoArguments = { '$FOLLOW(articles, item)': { status: { _eq: 'published' } } };

			expect(await ids('pages', { filter: twoArguments }, null)).toEqual([1]);
		});

		test('should filter and sort through an a2o collection', async () => {
			expect(await ids('articles', { filter: { 'item:pages': { title: { _eq: 'other' } } } }, null)).toEqual([5]);
			expect(await ids('articles', { sort: ['item:pages.title', 'id'] }, null)).toEqual([2, 3, 4, 6, 7, 8, 1, 5]);
		});

		test('should filter on paths through the same relation', async () => {
			const filter = { _and: [{ author: { name: { _eq: 'bob' } } }, { author: { id: { _gt: 1 } } }] };

			expect(await ids('articles', { filter }, null)).toEqual([5, 7]);
			expect(await ids('categories', { filter: { parent: { name: { _eq: 'root' } } } }, null)).toEqual([2, 3]);
		});

		test('should filter and sort on the foreign key of a related item', async () => {
			const query = { filter: { article: { author: { _eq: 2 } } }, sort: ['-article.author', 'id'] };

			expect(await ids('comments', query, null)).toEqual([10, 11, 12, 13, 14, 15]);
		});

		test('should sort the items a to-many filter matches once each', async () => {
			const filter = { comments: { text: { _eq: 'a' } } };

			expect(await ids('articles', { filter, sort: ['-title'] }, null)).toEqual([3, 7, 1, 5]);
			expect(await ids('articles', { filter, sort: ['-author.name', 'id'] }, null)).toEqual([5, 7, 1, 3]);
		});

		test('should sort each item once by its first row through a to-many relation', async () => {
			expect(await ids('articles', { sort: ['tags.tags_id', 'id'] }, null)).toEqual([3, 4, 6, 8, 1, 2, 7, 5]);
		});
	});

	describe('operators', () => {
		test.each([
			{ filter: { rating: { _between: [2, 4] } }, ids: [2, 5, 6] },
			{ filter: { rating: { _nbetween: [2, 4] } }, ids: [1, 3, 4, 7, 8] },
			{ filter: { rating: { _in: [1, 2] } }, ids: [4, 6] },
			{ filter: { rating: { _eq: null } }, ids: [3, 8] },
			{ filter: { title: { _ncontains: 'a' } }, ids: [4, 7] },
			{ filter: { title: { _icontains: 'ALP' } }, ids: [1, 5] },
			{ filter: { rating: { _neq: 5 } }, ids: [2, 3, 4, 5, 6, 8] },
			{ filter: { rating: { _nin: [1, 2] } }, ids: [1, 2, 3, 5, 7, 8] },
			{ filter: { rating: { _lt: 3 } }, ids: [4, 6] },
			{ filter: { title: { _neq: null } }, ids: [1, 2, 3, 5, 6, 7, 8] },
			{ filter: { title: { _nistarts_with: 'A' } }, ids: [2, 3, 4, 6, 7, 8] },
			{
				filter: { author: { '$FOLLOW(articles, author)': { _some: { title: { _eq: 'alpha' } } } } },
				ids: [1, 2, 5, 7, 8],
			},
			// Article 4 has no author and article 3 one that doesn't exist, so they have no related articles
			{
				filter: { author: { '$FOLLOW(articles, author)': { _none: { title: { _eq: 'alpha' } } } } },
				ids: [3, 4, 6],
			},
			{ filter: { _or: [{ title: {} }, { status: { _eq: 'draft' } }] }, ids: [2, 5] },
		] as { filter: Filter; ids: number[] }[])(
			'should filter articles on $filter',
			async ({ filter, ids: expected }) => {
				expect(await ids('articles', { filter }, null)).toEqual(expected);
			},
		);

		test.each([
			{ filter: { text: { _empty: true } }, ids: [3, 7, 12, 13] },
			{ filter: { text: { _nempty: false } }, ids: [3, 7, 12, 13] },
			{ filter: { text: { _nempty: true } }, ids: [1, 2, 4, 5, 6, 8, 9, 10, 11, 14, 15, 16, 17] },
		] as { filter: Filter; ids: number[] }[])(
			'should filter comments on $filter',
			async ({ filter, ids: expected }) => {
				expect(await ids('comments', { filter }, null)).toEqual(expected);
			},
		);

		test('should filter on a function', async () => {
			expect(await ids('articles', { filter: { 'year(published_on)': { _nnull: true } } }, null)).toEqual([1, 2]);
		});
	});

	describe('aggregates', () => {
		test('should count every item', async () => {
			expect(await read('articles', { aggregate: { count: ['*'] } }, null)).toEqual([{ count: 8 }]);
			expect(await read('articles', { aggregate: { countAll: [] } }, null)).toEqual([{ countAll: 8 }]);
		});

		test('should give each aggregate under its function', async () => {
			const aggregate = { count: ['id'], countDistinct: ['id'], countAll: ['*'], sum: ['rating'] };

			expect(await read('articles', { aggregate }, null)).toEqual([
				{ count: { id: 8 }, countDistinct: { id: 8 }, countAll: 8, sum: { rating: 20 } },
			]);
		});

		test('should count each item once through a filter that repeats rows', async () => {
			const filter = { comments: { text: { _eq: 'a' } } };

			expect(await read('articles', { aggregate: { count: ['*'] }, filter }, null)).toEqual([{ count: 4 }]);

			expect(
				await read('articles', { aggregate: { count: ['id'], countDistinct: ['id'], countAll: ['*'] }, filter }, null),
			).toEqual([{ count: { id: 4 }, countDistinct: { id: 4 }, countAll: 4 }]);

			const byAuthor = { aggregate: { countDistinct: ['id'] }, filter: { author: { name: { _eq: 'ada' } } } };

			expect(await read('articles', byAuthor, null)).toEqual([{ countDistinct: { id: 3 } }]);
		});

		test('should aggregate the searched items', async () => {
			expect(await read('articles', { aggregate: { count: ['*'] }, search: 'alpha' }, null)).toEqual([{ count: 2 }]);
		});

		test('should sort groups by an aggregate', async () => {
			const sum = { group: ['status'], aggregate: { sum: ['rating'] }, sort: ['-sum.rating', 'status'] };
			const count = { group: ['status'], aggregate: { count: ['*'] }, sort: ['count', 'status'] };

			expect(await read('articles', sum, null)).toEqual([
				{ status: 'published', sum: { rating: 8 } },
				{ status: 'draft', sum: { rating: 7 } },
				{ status: 'archived', sum: { rating: 5 } },
			]);

			expect(await read('articles', count, null)).toEqual([
				{ status: 'archived', count: 1 },
				{ status: 'draft', count: 2 },
				{ status: 'published', count: 5 },
			]);
		});

		test('should page groups', async () => {
			const query = {
				group: ['status'],
				aggregate: { sum: ['rating'], avg: ['rating'] },
				sort: ['status'],
				limit: 2,
				offset: 1,
			};

			expect(await read('articles', query, null)).toEqual([
				{ status: 'draft', sum: { rating: 7 }, avg: { rating: 3.5 } },
				{ status: 'published', sum: { rating: 8 }, avg: { rating: 8 / 3 } },
			]);
		});

		test('should aggregate a function under the field as written', async () => {
			const aggregate = { min: ['year(published_on)'], max: ['year(published_on)', 'published_on'] };

			expect(await read('articles', { aggregate, filter: { id: { _in: [1, 2] } } }, null)).toEqual([
				{ min: { 'year(published_on)': 2023 }, max: { 'year(published_on)': 2024, published_on: '2024-01-15' } },
			]);

			expect(await read('articles', { aggregate: { countDistinct: ['year(published_on)'] } }, null)).toEqual([
				{ countDistinct: { 'year(published_on)': 2 } },
			]);
		});

		test('should sort groups by an aggregated function', async () => {
			const query = {
				group: ['status'],
				aggregate: { max: ['month(published_on)'] },
				sort: ['-max.month(published_on)', 'status'],
			};

			expect(await read('articles', query, null)).toEqual([
				{ status: 'draft', max: { 'month(published_on)': 6 } },
				{ status: 'published', max: { 'month(published_on)': 1 } },
				{ status: 'archived', max: { 'month(published_on)': null } },
			]);
		});

		test('should group on a function', async () => {
			expect(await read('articles', { group: ['json(data, a.b)'], aggregate: { count: ['*'] } }, null)).toEqual([
				{ data_a_b_json: null, count: 6 },
				{ data_a_b_json: 1, count: 1 },
				{ data_a_b_json: 2, count: 1 },
			]);
		});

		test('should give the group in place of the requested fields', async () => {
			const query = { fields: ['title'], group: ['status'], aggregate: { count: ['*'] } };

			expect(await read('articles', query, null)).toEqual([
				{ status: 'archived', count: 1 },
				{ status: 'draft', count: 2 },
				{ status: 'published', count: 5 },
			]);
		});

		test('should give the requested fields for an empty aggregate', async () => {
			const query = { fields: ['title'], aggregate: {}, filter: { id: { _in: [1, 2] } } };

			expect(await read('articles', query, null)).toEqual([{ title: 'alpha' }, { title: 'beta' }]);
		});
	});

	describe('fields', () => {
		test('should conceal a concealed field that has a value', async () => {
			expect(await read('users', {}, [{ collection: 'users' }])).toEqual([
				{ id: 1, name: 'ada', password: '**********' },
				{ id: 2, name: 'bob', password: null },
				{ id: 3, name: null, password: '**********' },
			]);
		});

		test('should read a collection whose key starts with an underscore', async () => {
			expect(await read('underscored', { fields: ['name'] }, null)).toEqual([{ name: 'u1' }, { name: 'u2' }]);
		});

		test('should give only the readable fields by default', async () => {
			const rows = [{ collection: 'articles', fields: ['id', 'title'] }];

			expect(await read('articles', { filter: { id: { _in: [1, 2] } } }, rows)).toEqual([
				{ id: 1, title: 'alpha' },
				{ id: 2, title: 'beta' },
			]);
		});

		test('should give functions under their output names', async () => {
			const query = {
				fields: ['id', 'json(data, a.b)', 'count(comments)', 'comments.json(data, a)'],
				filter: { id: { _in: [1, 2] } },
			};

			expect(await read('articles', query, null)).toEqual([
				{
					id: 1,
					data_a_b_json: 1,
					comments_count: 5,
					comments: [
						{ data_a_json: 1 },
						{ data_a_json: null },
						{ data_a_json: null },
						{ data_a_json: 2 },
						{ data_a_json: null },
					],
				},
				{
					id: 2,
					data_a_b_json: 2,
					comments_count: 3,
					comments: [{ data_a_json: null }, { data_a_json: null }, { data_a_json: null }],
				},
			]);
		});

		test('should sort by the output name of a function', async () => {
			const query = {
				fields: ['id', 'json(data, a.b)'],
				sort: ['-data_a_b_json', 'id'],
				filter: { id: { _in: [1, 2, 3] } },
			};

			expect(await read('articles', query, null)).toEqual([
				{ id: 2, data_a_b_json: 2 },
				{ id: 1, data_a_b_json: 1 },
				{ id: 3, data_a_b_json: null },
			]);
		});

		test('should give a field under its alias', async () => {
			const filter = { id: { _in: [1, 2] } };

			expect(await read('articles', { fields: ['headline'], alias: { headline: 'title' }, filter }, null)).toEqual([
				{ headline: 'alpha' },
				{ headline: 'beta' },
			]);

			expect(
				await read('articles', { fields: ['id', 'f(x)'], alias: { 'f(x)': 'json(data, a.b)' }, filter }, null),
			).toEqual([
				{ id: 1, 'f(x)': 1 },
				{ id: 2, 'f(x)': 2 },
			]);
		});

		test('should sort by the manual sort field, or the key where the rules hide it', async () => {
			expect(await ids('sorted', {}, null)).toEqual([4, 2, 3, 1]);
			expect(await ids('sorted', {}, [{ collection: 'sorted', fields: ['id'] }])).toEqual([1, 2, 3, 4]);
		});

		test('should expand wildcards, with or without the backlink', async () => {
			const articleComments = async (backlink: boolean) => {
				const [comment] = await read('comments', { fields: ['*.*.*'], backlink, filter: { id: { _eq: 6 } } }, null);
				return comment!['article'].comments;
			};

			expect(await articleComments(false)).toEqual([6, 7, 8]);

			expect(await articleComments(true)).toEqual([
				{ id: 6, text: 'x', data: null, article: 2 },
				{ id: 7, text: null, data: null, article: 2 },
				{ id: 8, text: 'x', data: null, article: 2 },
			]);
		});

		test('should search text, numbers and uuids', async () => {
			expect(await ids('articles', { search: '5' }, null)).toEqual([1, 5, 7]);
			expect(await ids('articles', { search: '5d3b6f5e-2c1a-4b8e-9f0a-1c2d3e4f5a6b' }, null)).toEqual([1]);

			expect(await ids('articles', { search: 'abc' }, [{ collection: 'articles', fields: ['id', 'rating'] }])).toEqual(
				[],
			);

			const rows: Partial<Permission>[] = [
				{ collection: 'articles', permissions: itemRule, fields: ['id', 'title'] },
				{ collection: 'articles', permissions: { rating: { _gt: 3 } }, fields: ['id', 'body'] },
			];

			expect(await ids('articles', { search: 'a' }, rows)).toEqual([1, 3, 6, 8]);
		});

		test('should page the root', async () => {
			expect(await ids('articles', { limit: 2, offset: 1, page: 2 }, null)).toEqual([3, 4]);
			expect(await ids('articles', { limit: -1, offset: 6 }, null)).toEqual([7, 8]);
		});
	});
});
