import type { Item, Permission } from '@directus/types';
import type { Knex } from 'knex';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createDefaultAccountability } from '../../permissions/utils/create-default-accountability.js';
import { corpus, rulesFrom, schema } from '../../test-utils/build-ast.js';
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
	// Authors that are shared, missing (99) and null; items in every collection, missing, null and non-canonical ('01')
	articles: [
		{
			id: 1,
			title: 'alpha',
			status: 'published',
			rating: 5,
			published_on: '2024-01-15',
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
			published_on: '2023-06-01',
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
	// 0 to 5 per article, with ties and nulls on text; one without an article, one on a missing article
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

// `title` and `comments` only where the item rule matches
const fieldRules: Partial<Permission>[] = [
	{ collection: 'articles', permissions: itemRule, fields: ['title', 'comments'] },
	{ collection: 'articles', permissions: {}, fields: ['id', 'author'] },
	{ collection: 'comments' },
	{ collection: 'users' },
];

type Case = (typeof corpus)[number] & { stripNonRequested?: boolean };

const cases: Case[] = [
	...corpus,
	...corpus
		.filter(({ name }) => name.startsWith('field split on'))
		.map((entry) => ({ ...entry, name: `${entry.name}, without stripping`, stripNonRequested: false })),
	{
		name: 'alias only',
		collection: 'articles',
		query: { fields: ['headline'], alias: { headline: 'title' } },
		rows: null,
	},
	{
		name: 'aliases with fields',
		collection: 'articles',
		query: { fields: ['headline', 'id'], alias: { headline: 'title' } },
		rows: null,
	},
	{
		name: 'alias that looks like a function, of a json field',
		collection: 'articles',
		query: { fields: ['id', 'f(x)'], alias: { 'f(x)': 'json(data, a.b)' } },
		rows: null,
	},
	{
		name: 'without stripping',
		collection: 'articles',
		query: { fields: ['title', 'author.name', 'comments.text', 'item:pages.title', 'tags.tags_id.name'] },
		rows: null,
		stripNonRequested: false,
	},
	// The aliased m2o lands after the o2m flag, which the o2m list replaces at the end of the row
	{
		name: 'without stripping, o2m access flags',
		collection: 'articles',
		query: { fields: ['id', 'title', 'a2.name', 'comments.text'], alias: { a2: 'author' } },
		rows: fieldRules,
		stripNonRequested: false,
	},
	{ name: 'o2m access flags', collection: 'articles', query: { fields: ['comments.text', 'id'] }, rows: fieldRules },
	{ name: 'o2m with no subfields', collection: 'articles', query: { fields: ['id', 'comments'] }, rows: null },
	{ name: 'scoped a2o with no subfields', collection: 'articles', query: { fields: ['item:pages'] }, rows: null },
	{
		name: 'self o2m',
		collection: 'categories',
		query: { fields: ['children.name'] },
		rows: null,
	},
	{
		name: 'self o2m with its m2o',
		collection: 'categories',
		query: { fields: ['id', 'name', 'parent.name', 'children.name', 'children.children.id'] },
		rows: null,
	},
	{
		name: 'nested m2o under an o2m',
		collection: 'articles',
		query: { fields: ['id', 'comments.article.title'] },
		rows: null,
	},
	// No a2o target in the test schema has an m2o, so this uses an a2o under a nested m2o instead
	{
		name: 'a2o under a nested m2o',
		collection: 'comments',
		query: { fields: ['text', 'article.title', 'article.item:pages.title', 'article.item:headings.id'] },
		rows: null,
	},
	{ name: 'every a2o collection', collection: 'comments', query: { fields: ['id', 'article.item.*'] }, rows: null },
	{
		name: 'a2o with no readable collection',
		collection: 'articles',
		query: { fields: ['id', 'item.*'] },
		rows: [{ collection: 'articles' }],
	},
	{
		name: 'aliased field on an a2o node',
		collection: 'articles',
		query: { fields: ['id', 'item:pages.t'], deep: { 'item:pages': { _alias: { t: 'title' } } } },
		rows: null,
	},
	{
		name: 'o2m node with only an aliased field',
		collection: 'articles',
		query: { fields: ['id', 'comments.t'], deep: { comments: { _alias: { t: 'text' } } } },
		rows: null,
	},
	{ name: 'aliased m2o', collection: 'articles', query: { fields: ['a2.name'], alias: { a2: 'author' } }, rows: null },
	{ name: 'aliased a2o', collection: 'articles', query: { fields: ['id', 'i.*'], alias: { i: 'item' } }, rows: null },
	{
		name: 'nested m2o without keys',
		collection: 'articles',
		query: { fields: ['id', 'author.name'], filter: { author: { _null: true } } },
		rows: null,
	},
	{
		name: 'o2m under a hidden parent key',
		collection: 'articles',
		query: { fields: ['title', 'comments.text'] },
		rows: [
			{ collection: 'articles', permissions: itemRule, fields: ['id'] },
			{ collection: 'articles', permissions: {}, fields: ['title', 'comments'] },
			{ collection: 'comments' },
		],
	},
	{
		name: 'o2m page, offset and limit',
		collection: 'articles',
		query: { fields: ['id', 'comments.text'], deep: { comments: { _limit: 2, _offset: 1, _page: 2 } } },
		rows: null,
	},
	{
		name: 'o2m nullable sort with ties',
		collection: 'articles',
		query: { fields: ['id', 'comments.text'], deep: { comments: { _sort: ['-text'], _limit: 3 } } },
		rows: null,
	},
	{
		name: 'o2m nullable sort, ascending',
		collection: 'articles',
		query: { fields: ['id', 'comments.text'], deep: { comments: { _sort: ['text'] } } },
		rows: null,
	},
	{
		name: 'o2m m2o sort',
		collection: 'articles',
		query: { fields: ['id', 'comments.text'], deep: { comments: { _sort: ['article.title', 'text'], _limit: 2 } } },
		rows: null,
	},
	{
		name: 'o2m to-many filter (inner/wrapper)',
		collection: 'articles',
		query: {
			fields: ['id', 'comments.text'],
			deep: {
				comments: { _filter: { article: { tags: { tags_id: { name: { _eq: 'red' } } } } }, _limit: 2, _offset: 1 },
			},
		},
		rows: null,
	},
	{
		name: 'o2m multi-relational sort (firstRow wrapper)',
		collection: 'articles',
		query: { fields: ['id', 'comments.text'], deep: { comments: { _sort: ['article.tags.tags_id'], _limit: 2 } } },
		rows: null,
	},
	{
		name: 'o2m with item rules and a limit',
		collection: 'articles',
		query: { fields: ['id', 'comments.text'], deep: { comments: { _limit: 1, _offset: 1 } } },
		rows: [{ collection: 'articles' }, { collection: 'comments', permissions: { text: { _nnull: true } } }],
	},
	{
		name: 'o2m group (fallback)',
		collection: 'articles',
		query: { fields: ['id', 'comments.text'], deep: { comments: { _group: ['text'] } } },
		rows: null,
	},
	{
		name: 'self o2m with a limit',
		collection: 'categories',
		query: { fields: ['id', 'children.name'], deep: { children: { _limit: 1, _sort: ['-name'] } } },
		rows: null,
	},
	{
		name: 'o2m without a limit',
		collection: 'articles',
		query: { fields: ['id', 'comments.id'], deep: { comments: { _limit: -1, _offset: 1 } } },
		rows: null,
	},
	{
		name: 'everything',
		collection: 'articles',
		query: { fields: ['*', 'author.*', 'comments.*', 'item.*', 'tags.*.*'] },
		rows: null,
	},
	{ name: 'users with a password', collection: 'users', query: {}, rows: [{ collection: 'users' }] },
	{ name: 'underscored key', collection: 'underscored', query: { fields: ['name'] }, rows: null },
	{
		name: 'functions',
		collection: 'articles',
		query: { fields: ['id', 'year(published_on)', 'json(data, a.b)'] },
		rows: null,
	},
	{
		name: 'aggregates',
		collection: 'articles',
		query: { aggregate: { count: ['*', 'id'], sum: ['rating'] } },
		rows: null,
	},
	{ name: 'empty aggregate', collection: 'articles', query: { fields: ['title'], aggregate: {} }, rows: null },
	{ name: 'empty aggregate, no fields', collection: 'articles', query: { fields: [], aggregate: {} }, rows: null },
	{ name: 'aggregate without a field', collection: 'articles', query: { aggregate: { count: [] } }, rows: null },
	{ name: 'countAll as GraphQL asks', collection: 'articles', query: { aggregate: { countAll: [] } }, rows: null },
	{
		name: 'group on a function',
		collection: 'articles',
		query: { group: ['year(published_on)'], aggregate: { count: ['*'] } },
		rows: null,
	},
];

describe('executePlan', () => {
	let db: Knex;

	beforeAll(async () => {
		db = await createReadDatabase(seed);
	});

	afterAll(async () => {
		await db.destroy();
	});

	test.each(cases)('should give the rows for $name', async ({ collection, query, rows, stripNonRequested = true }) => {
		const rules = rows ? rulesFrom(rows) : null;
		const accountability = rows ? createDefaultAccountability() : null;
		let ast;

		try {
			ast = buildAst({ collection, query }, { schema, rules });
		} catch (error) {
			expect((error as Error).message).toMatchSnapshot();
			return;
		}

		const result = await executePlan(planRead(ast), { knex: db, schema, accountability, stripNonRequested });

		// Stringified so the snapshot keeps the response's key order
		expect(JSON.stringify(result, null, '\t')).toMatchSnapshot();
	});
});
