import { SchemaBuilder } from '@directus/schema-builder';
import type { Accountability, SchemaOverview } from '@directus/types';
import { getRelation } from '@directus/utils';
import knex from 'knex';
import { expect, test, vi } from 'vitest';
import { fetchAllowedFields } from '../../../permissions/modules/fetch-allowed-fields/fetch-allowed-fields.js';
import { Client_SQLite3 } from '../../run-ast/lib/apply-query/mock.js';
import { parseFields } from './parse-fields.js';

vi.mock('../../../permissions/modules/fetch-allowed-fields/fetch-allowed-fields.js');

const fetchAllowedFieldsMock = vi.mocked(fetchAllowedFields);

const accountability = {
	admin: true,
} as Accountability;

const db = vi.mocked(knex.default({ client: Client_SQLite3 }));

const schema = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('date').dateTime();
	})
	.build();

test('parse fields without any fields', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const result = await parseFields(
		{ accountability, fields: [], parentCollection: 'articles', query: {} },
		{ knex: db, schema },
	);

	expect(result).toEqual([]);
});

test('parse fields with id and title', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const result = await parseFields(
		{ accountability, fields: ['id', 'title'], parentCollection: 'articles', query: {} },
		{ knex: db, schema },
	);

	expect(result).toEqual([
		{
			alias: false,
			fieldKey: 'id',
			name: 'id',
			type: 'field',
			whenCase: [],
		},
		{
			alias: false,
			fieldKey: 'title',
			name: 'title',
			type: 'field',
			whenCase: [],
		},
	]);
});

const schemaRelational = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('date').dateTime();
		c.field('author').m2o('users');
		c.field('links').o2m('links', 'article_id');
		c.field('tags').m2m('tags');
	})
	.collection('users', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.build();

test('parse fields with m2o relation', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const result = await parseFields(
		{ accountability, fields: ['id', 'author.name'], parentCollection: 'articles', query: {} },
		{ knex: db, schema: schemaRelational },
	);

	expect(result).toEqual([
		{
			alias: false,
			fieldKey: 'id',
			name: 'id',
			type: 'field',
			whenCase: [],
		},
		{
			cases: [],
			children: [
				{
					alias: false,
					fieldKey: 'name',
					name: 'name',
					type: 'field',
					whenCase: [],
				},
			],
			fieldKey: 'author',
			name: 'users',
			parentKey: 'id',
			query: {},
			relatedKey: 'id',
			relation: getRelation(schemaRelational.relations, 'articles', 'author'),
			type: 'm2o',
			whenCase: [],
		},
	]);
});

test('parse fields preserves the requested field order when a relational field is placed between direct fields (#25521)', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const result = await parseFields(
		{ accountability, fields: ['id', 'author.name', 'title'], parentCollection: 'articles', query: {} },
		{ knex: db, schema: schemaRelational },
	);

	expect(result.map((node) => node.fieldKey)).toEqual(['id', 'author', 'title']);
});

test('parse fields with o2m relation', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const result = await parseFields(
		{ accountability, fields: ['id', 'links.id'], parentCollection: 'articles', query: {} },
		{ knex: db, schema: schemaRelational },
	);

	expect(result).toEqual([
		{
			alias: false,
			fieldKey: 'id',
			name: 'id',
			type: 'field',
			whenCase: [],
		},
		{
			cases: [],
			children: [
				{
					alias: false,
					fieldKey: 'id',
					name: 'id',
					type: 'field',
					whenCase: [],
				},
			],
			fieldKey: 'links',
			name: 'links',
			parentKey: 'id',
			query: {
				sort: ['id'],
			},
			relatedKey: 'id',
			relation: getRelation(schemaRelational.relations, 'articles', 'links'),
			type: 'o2m',
			whenCase: [],
		},
	]);
});

test('parse fields with m2m relation', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const result = await parseFields(
		{ accountability, fields: ['id', 'tags.tags_id.id'], parentCollection: 'articles', query: {} },
		{ knex: db, schema: schemaRelational },
	);

	expect(result).toEqual([
		{
			alias: false,
			fieldKey: 'id',
			name: 'id',
			type: 'field',
			whenCase: [],
		},
		{
			cases: [],
			children: [
				{
					cases: [],
					children: [
						{
							alias: false,
							fieldKey: 'id',
							name: 'id',
							type: 'field',
							whenCase: [],
						},
					],
					fieldKey: 'tags_id',
					name: 'tags',
					parentKey: 'id',
					query: {},
					relatedKey: 'id',
					relation: getRelation(schemaRelational.relations, 'articles_tags_junction', 'tags_id'),
					type: 'm2o',
					whenCase: [],
				},
			],
			fieldKey: 'tags',
			name: 'articles_tags_junction',
			parentKey: 'id',
			query: {
				sort: ['id'],
			},
			relatedKey: 'id',
			relation: getRelation(schemaRelational.relations, 'articles', 'tags'),
			type: 'o2m',
			whenCase: [],
		},
	]);
});

test('parse fields with *.*.*', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const result = await parseFields(
		{ accountability, fields: ['*.*.*'], parentCollection: 'articles', query: {} },
		{ knex: db, schema: schemaRelational },
	);

	expect(result).toEqual([
		{
			cases: [],
			children: [
				{
					alias: false,
					fieldKey: 'id',
					name: 'id',
					type: 'field',
					whenCase: [],
				},
				{
					alias: false,
					fieldKey: 'name',
					name: 'name',
					type: 'field',
					whenCase: [],
				},
			],
			fieldKey: 'author',
			name: 'users',
			parentKey: 'id',
			query: {},
			relatedKey: 'id',
			relation: getRelation(schemaRelational.relations, 'articles', 'author'),
			type: 'm2o',
			whenCase: [],
		},
		{
			cases: [],
			children: [
				{
					cases: [],
					children: [
						{
							alias: false,
							fieldKey: 'id',
							name: 'id',
							type: 'field',
							whenCase: [],
						},
						{
							alias: false,
							fieldKey: 'title',
							name: 'title',
							type: 'field',
							whenCase: [],
						},
						{
							alias: false,
							fieldKey: 'date',
							name: 'date',
							type: 'field',
							whenCase: [],
						},
						{
							alias: false,
							fieldKey: 'author',
							name: 'author',
							type: 'field',
							whenCase: [],
						},
						{
							cases: [],
							children: [],
							fieldKey: 'links',
							name: 'links',
							parentKey: 'id',
							query: {
								sort: ['id'],
							},
							relatedKey: 'id',
							relation: getRelation(schemaRelational.relations, 'links', 'article_id'),
							type: 'o2m',
							whenCase: [],
						},
						{
							cases: [],
							children: [],
							fieldKey: 'tags',
							name: 'articles_tags_junction',
							parentKey: 'id',
							query: {
								sort: ['id'],
							},
							relatedKey: 'id',
							relation: getRelation(schemaRelational.relations, 'articles_tags_junction', 'articles_id'),
							type: 'o2m',
							whenCase: [],
						},
					],
					fieldKey: 'article_id',
					name: 'articles',
					parentKey: 'id',
					query: {},
					relatedKey: 'id',
					relation: getRelation(schemaRelational.relations, 'links', 'article_id'),
					type: 'm2o',
					whenCase: [],
				},
				{
					alias: false,
					fieldKey: 'id',
					name: 'id',
					type: 'field',
					whenCase: [],
				},
			],
			fieldKey: 'links',
			name: 'links',
			parentKey: 'id',
			query: {
				sort: ['id'],
			},
			relatedKey: 'id',
			relation: getRelation(schemaRelational.relations, 'links', 'article_id'),
			type: 'o2m',
			whenCase: [],
		},
		{
			cases: [],
			children: [
				{
					cases: [],
					children: [
						{
							alias: false,
							fieldKey: 'id',
							name: 'id',
							type: 'field',
							whenCase: [],
						},
						{
							alias: false,
							fieldKey: 'title',
							name: 'title',
							type: 'field',
							whenCase: [],
						},
						{
							alias: false,
							fieldKey: 'date',
							name: 'date',
							type: 'field',
							whenCase: [],
						},
						{
							alias: false,
							fieldKey: 'author',
							name: 'author',
							type: 'field',
							whenCase: [],
						},
						{
							cases: [],
							children: [],
							fieldKey: 'links',
							name: 'links',
							parentKey: 'id',
							query: {
								sort: ['id'],
							},
							relatedKey: 'id',
							relation: getRelation(schemaRelational.relations, 'links', 'article_id'),
							type: 'o2m',
							whenCase: [],
						},
						{
							cases: [],
							children: [],
							fieldKey: 'tags',
							name: 'articles_tags_junction',
							parentKey: 'id',
							query: {
								sort: ['id'],
							},
							relatedKey: 'id',
							relation: getRelation(schemaRelational.relations, 'articles_tags_junction', 'articles_id'),
							type: 'o2m',
							whenCase: [],
						},
					],
					fieldKey: 'articles_id',
					name: 'articles',
					parentKey: 'id',
					query: {},
					relatedKey: 'id',
					relation: getRelation(schemaRelational.relations, 'articles_tags_junction', 'articles_id'),
					type: 'm2o',
					whenCase: [],
				},
				{
					cases: [],
					children: [
						{
							alias: false,
							fieldKey: 'id',
							name: 'id',
							type: 'field',
							whenCase: [],
						},
					],
					fieldKey: 'tags_id',
					name: 'tags',
					parentKey: 'id',
					query: {},
					relatedKey: 'id',
					relation: getRelation(schemaRelational.relations, 'articles_tags_junction', 'tags_id'),
					type: 'm2o',
					whenCase: [],
				},
				{
					alias: false,
					fieldKey: 'id',
					name: 'id',
					type: 'field',
					whenCase: [],
				},
			],
			fieldKey: 'tags',
			name: 'articles_tags_junction',
			parentKey: 'id',
			query: {
				sort: ['id'],
			},
			relatedKey: 'id',
			relation: getRelation(schemaRelational.relations, 'articles_tags_junction', 'articles_id'),
			type: 'o2m',
			whenCase: [],
		},
		{
			alias: false,
			fieldKey: 'id',
			name: 'id',
			type: 'field',
			whenCase: [],
		},
		{
			alias: false,
			fieldKey: 'title',
			name: 'title',
			type: 'field',
			whenCase: [],
		},
		{
			alias: false,
			fieldKey: 'date',
			name: 'date',
			type: 'field',
			whenCase: [],
		},
	]);
});

test('parse fields with links.*.* and backlinks disabled', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const result = await parseFields(
		{ accountability, fields: ['links.*.*'], parentCollection: 'articles', query: { backlink: false } },
		{ knex: db, schema: schemaRelational },
	);

	expect(result).toEqual([
		{
			cases: [],
			children: [
				{
					alias: false,
					fieldKey: 'id',
					name: 'id',
					type: 'field',
					whenCase: [],
				},
				{
					alias: false,
					fieldKey: 'article_id',
					name: 'article_id',
					type: 'field',
					whenCase: [],
				},
			],
			fieldKey: 'links',
			name: 'links',
			parentKey: 'id',
			query: {
				sort: ['id'],
			},
			relatedKey: 'id',
			relation: getRelation(schemaRelational.relations, 'links', 'article_id'),
			type: 'o2m',
			whenCase: [],
		},
	]);
});

const schemaWithJson = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('date').dateTime();
		c.field('metadata').json();
	})
	.build();

test('parse fields with year function', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const result = await parseFields(
		{ accountability, fields: ['id', 'year(date)'], parentCollection: 'articles', query: {} },
		{ knex: db, schema },
	);

	expect(result).toEqual([
		{
			alias: false,
			fieldKey: 'id',
			name: 'id',
			type: 'field',
			whenCase: [],
		},
		{
			alias: false,
			fieldKey: 'year(date)',
			name: 'year(date)',
			type: 'field',
			whenCase: [],
		},
	]);
});

test('parse fields with direct json function', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const result = await parseFields(
		{ accountability, fields: ['id', 'json(metadata, color)'], parentCollection: 'articles', query: {} },
		{ knex: db, schema: schemaWithJson },
	);

	expect(result).toEqual([
		{
			alias: false,
			fieldKey: 'id',
			name: 'id',
			type: 'field',
			whenCase: [],
		},
		{
			type: 'functionField',
			fieldKey: 'json(metadata, color)',
			name: 'json(metadata, color)',
			query: {},
			relatedCollection: 'articles',
			whenCase: [],
			cases: [],
		},
	]);
});

test('parse fields with json function containing nested path', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const result = await parseFields(
		{
			accountability,
			fields: ['id', 'json(metadata, user.name)', 'title'],
			parentCollection: 'articles',
			query: {},
		},
		{ knex: db, schema: schemaWithJson },
	);

	expect(result).toEqual([
		{
			alias: false,
			fieldKey: 'id',
			name: 'id',
			type: 'field',
			whenCase: [],
		},
		{
			type: 'functionField',
			fieldKey: 'json(metadata, user.name)',
			name: 'json(metadata, user.name)',
			query: {},
			relatedCollection: 'articles',
			whenCase: [],
			cases: [],
		},
		{
			alias: false,
			fieldKey: 'title',
			name: 'title',
			type: 'field',
			whenCase: [],
		},
	]);
});

test('parse fields distinguishes json function from relational fields', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	// Create schema with both relational fields and json field
	const schemaWithBoth = new SchemaBuilder()
		.collection('articles', (c) => {
			c.field('id').id();
			c.field('title').string();
			c.field('author').m2o('users');
			c.field('metadata').json();
		})
		.collection('users', (c) => {
			c.field('id').id();
			c.field('name').string();
		})
		.build();

	const result = await parseFields(
		{
			accountability,
			fields: ['id', 'author.name', 'json(metadata, color)'],
			parentCollection: 'articles',
			query: {},
		},
		{ knex: db, schema: schemaWithBoth },
	);

	// author.name should be a relational field (m2o node)
	// json(metadata, color) should be a functionField node
	expect(result).toHaveLength(3);

	expect(result[0]).toEqual({
		alias: false,
		fieldKey: 'id',
		name: 'id',
		type: 'field',
		whenCase: [],
	});

	// author.name was requested before json(metadata, color), so the relational node keeps
	// that position rather than the function field jumping ahead of it.
	expect(result[1]?.type).toBe('m2o');

	expect(result[2]).toEqual({
		type: 'functionField',
		fieldKey: 'json(metadata, color)',
		name: 'json(metadata, color)',
		query: {},
		relatedCollection: 'articles',
		whenCase: [],
		cases: [],
	});
});

const schemaM2A = new SchemaBuilder()
	.collection('blog', (c) => {
		c.field('id').id();
		c.field('blocks').m2a(['text']);
	})
	.collection('text', (c) => {
		c.field('id').id();
		c.field('author').m2o('users');
	})
	.collection('users', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.build();

function withInactiveCollection(collection: string): SchemaOverview {
	return {
		...schemaM2A,
		collections: {
			...schemaM2A.collections,
			[collection]: { ...schemaM2A.collections[collection]!, status: 'inactive' },
		},
	};
}

test('parse fields with an aliased m2o nested inside an m2a block (#27772)', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const result = await parseFields(
		{
			accountability,
			parentCollection: 'blog_blocks',
			fields: ['item:text.a.name'],
			query: { alias: {} },
			deep: { 'item:text': { _alias: { a: 'author' } } },
		},
		{ knex: db, schema: schemaM2A },
	);

	expect(result).toEqual([
		{
			type: 'a2o',
			names: ['text'],
			children: {
				text: [
					{
						type: 'm2o',
						name: 'users',
						fieldKey: 'a',
						parentKey: 'id',
						relatedKey: 'id',
						relation: getRelation(schemaM2A.relations, 'text', 'author'),
						query: {},
						children: [
							{
								type: 'field',
								name: 'name',
								fieldKey: 'name',
								whenCase: [],
								alias: false,
							},
						],
						cases: [],
						whenCase: [],
					},
				],
			},
			query: { text: { alias: { a: 'author' } } },
			relatedKey: { text: 'id' },
			parentKey: 'id',
			fieldKey: 'item',
			relation: getRelation(schemaM2A.relations, 'blog_blocks', 'item'),
			cases: {},
			whenCase: [],
		},
	]);
});

test('parse fields with a non-aliased m2o nested inside an m2a block', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const result = await parseFields(
		{
			accountability,
			parentCollection: 'blog_blocks',
			fields: ['item:text.author.name'],
			query: { alias: {} },
			deep: {},
		},
		{ knex: db, schema: schemaM2A },
	);

	expect(result).toEqual([
		{
			type: 'a2o',
			names: ['text'],
			children: {
				text: [
					{
						type: 'm2o',
						name: 'users',
						fieldKey: 'author',
						parentKey: 'id',
						relatedKey: 'id',
						relation: getRelation(schemaM2A.relations, 'text', 'author'),
						query: {},
						children: [
							{
								type: 'field',
								name: 'name',
								fieldKey: 'name',
								whenCase: [],
								alias: false,
							},
						],
						cases: [],
						whenCase: [],
					},
				],
			},
			query: { text: {} },
			relatedKey: { text: 'id' },
			parentKey: 'id',
			fieldKey: 'item',
			relation: getRelation(schemaM2A.relations, 'blog_blocks', 'item'),
			cases: {},
			whenCase: [],
		},
	]);
});

test('parse fields rejects an inactive collection named through the a2o scope syntax', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const schema = withInactiveCollection('text');

	await expect(
		parseFields(
			{
				accountability,
				parentCollection: 'blog_blocks',
				fields: ['item:text.id'],
				query: { alias: {} },
			},
			{ knex: db, schema },
		),
	).rejects.toMatchObject({ code: 'COLLECTION_INACTIVE', extensions: { collection: 'text' } });
});

test('parse fields silently ignores an a2o scope naming a collection that does not exist', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const result = await parseFields(
		{
			accountability,
			parentCollection: 'blog_blocks',
			fields: ['item:nonexistent_collection.id'],
			query: { alias: {} },
		},
		{ knex: db, schema: schemaM2A },
	);

	expect(result).toEqual([expect.objectContaining({ type: 'a2o', names: ['text'] })]);
});

test.each([
	['a field that does not exist', 'blog_blocks', 'nope:text.id'],
	['a field that does not exist without nested fields', 'blog_blocks', 'nope:text'],
	['an m2o field', 'text', 'author:users.name'],
	['a regular field', 'users', 'name:text.id'],
])('parse fields rejects the a2o scope syntax on %s', async (_, parentCollection, field) => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	await expect(
		parseFields(
			{ accountability, parentCollection, fields: [field], query: { alias: {} } },
			{ knex: db, schema: schemaM2A },
		),
	).rejects.toMatchObject({ code: 'FORBIDDEN' });
});

test('parse fields skips an inactive collection that was only reached through an a2o wildcard', async () => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const schema = withInactiveCollection('text');

	const result = await parseFields(
		{
			accountability,
			parentCollection: 'blog_blocks',
			fields: ['item.*'],
			query: { alias: {} },
		},
		{ knex: db, schema },
	);

	expect(result).toEqual([expect.objectContaining({ type: 'a2o', names: [] })]);
});

test.each([
	['o2m', '$FOLLOW(links,article_id)'],
	['o2a', '$FOLLOW(links,article_id,collection)'],
	['non-existent collection', '$FOLLOW(does_not_exist,article_id)'],
	['oversized', `$FOLLOW(${'a'.repeat(500)})`],
])('parse fields ignores an alias pointing to an implicit %s $FOLLOW relation', async (_, follow) => {
	fetchAllowedFieldsMock.mockResolvedValueOnce([]);

	const result = await parseFields(
		{
			accountability,
			parentCollection: 'articles',
			fields: ['id', 'x.*'],
			query: { alias: { x: follow } },
		},
		{ knex: db, schema: schemaRelational },
	);

	expect(result).toEqual([expect.objectContaining({ type: 'field', name: 'id' })]);
});
