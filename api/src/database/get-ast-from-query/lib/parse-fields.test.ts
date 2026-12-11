import { SchemaBuilder } from '@directus/schema-builder';
import type { SchemaOverview } from '@directus/types';
import { getRelation } from '@directus/utils';
import { expect, test } from 'vitest';
import { parseFields } from './parse-fields.js';

const schema = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('date').dateTime();
	})
	.build();

test('parse fields without any fields', () => {
	const result = parseFields({ fields: [], parentCollection: 'articles', versioned: false, query: {} }, { schema });

	expect(result).toEqual([]);
});

test('parse fields with id and title', () => {
	const result = parseFields(
		{ fields: ['id', 'title'], parentCollection: 'articles', versioned: false, query: {} },
		{ schema },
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

test('parse fields with m2o relation', () => {
	const result = parseFields(
		{ fields: ['id', 'author.name'], parentCollection: 'articles', versioned: false, query: {} },
		{ schema: schemaRelational },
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
			versioned: false,
			whenCase: [],
		},
	]);
});

test('parse fields preserves the requested field order when a relational field is placed between direct fields (#25521)', () => {
	const result = parseFields(
		{ fields: ['id', 'author.name', 'title'], parentCollection: 'articles', versioned: false, query: {} },
		{ schema: schemaRelational },
	);

	expect(result.map((node) => node.fieldKey)).toEqual(['id', 'author', 'title']);
});

test('parse fields with o2m relation', () => {
	const result = parseFields(
		{ fields: ['id', 'links.id'], parentCollection: 'articles', versioned: false, query: {} },
		{ schema: schemaRelational },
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
			versioned: false,
			defaultSort: true,
			whenCase: [],
		},
	]);
});

test('parse fields with m2m relation', () => {
	const result = parseFields(
		{ fields: ['id', 'tags.tags_id.id'], parentCollection: 'articles', versioned: false, query: {} },
		{ schema: schemaRelational },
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
					versioned: false,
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
			versioned: false,
			defaultSort: true,
			whenCase: [],
		},
	]);
});

test('parse fields with *.*.*', () => {
	const result = parseFields(
		{ fields: ['*.*.*'], parentCollection: 'articles', versioned: false, query: {} },
		{ schema: schemaRelational },
	);

	expect(result).toMatchObject([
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
			versioned: false,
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
							defaultSort: true,
							versioned: false,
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
							defaultSort: true,
							versioned: false,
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
					versioned: false,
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
			defaultSort: true,
			versioned: false,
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
							defaultSort: true,
							versioned: false,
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
							defaultSort: true,
							versioned: false,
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
					versioned: false,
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
					versioned: false,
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
			defaultSort: true,
			versioned: false,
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

test('parse fields with links.*.* and backlinks disabled', () => {
	const result = parseFields(
		{ fields: ['links.*.*'], parentCollection: 'articles', versioned: false, query: { backlink: false } },
		{ schema: schemaRelational },
	);

	expect(result).toMatchObject([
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
			defaultSort: true,
			versioned: false,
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

test('parse fields with year function', () => {
	const result = parseFields(
		{ fields: ['id', 'year(date)'], parentCollection: 'articles', versioned: false, query: {} },
		{ schema },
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

test('parse fields with direct json function', () => {
	const result = parseFields(
		{ fields: ['id', 'json(metadata, color)'], parentCollection: 'articles', versioned: false, query: {} },
		{ schema: schemaWithJson },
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

test('parse fields with json function containing nested path', () => {
	const result = parseFields(
		{
			fields: ['id', 'json(metadata, user.name)', 'title'],
			parentCollection: 'articles',
			versioned: false,
			query: {},
		},
		{ schema: schemaWithJson },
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

test('parse fields distinguishes json function from relational fields', () => {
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

	const result = parseFields(
		{
			fields: ['id', 'author.name', 'json(metadata, color)'],
			parentCollection: 'articles',
			versioned: false,
			query: {},
		},
		{ schema: schemaWithBoth },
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

test('parse fields with an aliased m2o nested inside an m2a block (#27772)', () => {
	const result = parseFields(
		{
			parentCollection: 'blog_blocks',
			versioned: false,
			fields: ['item:text.a.name'],
			query: { alias: {} },
			deep: { 'item:text': { _alias: { a: 'author' } } },
		},
		{ schema: schemaM2A },
	);

	expect(result).toEqual([
		{
			type: 'a2o',
			versioned: false,
			names: ['text'],
			children: {
				text: [
					{
						type: 'm2o',
						versioned: false,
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

test('parse fields with a non-aliased m2o nested inside an m2a block', () => {
	const result = parseFields(
		{
			parentCollection: 'blog_blocks',
			versioned: false,
			fields: ['item:text.author.name'],
			query: { alias: {} },
			deep: {},
		},
		{ schema: schemaM2A },
	);

	expect(result).toEqual([
		{
			type: 'a2o',
			versioned: false,
			names: ['text'],
			children: {
				text: [
					{
						type: 'm2o',
						versioned: false,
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

test('parse fields keeps an inactive collection named through the a2o scope syntax, for validateAst to reject', () => {
	const schema = withInactiveCollection('text');

	const result = parseFields(
		{
			parentCollection: 'blog_blocks',
			versioned: false,
			fields: ['item:text.id'],
			query: { alias: {} },
		},
		{ schema },
	);

	expect(result).toEqual([expect.objectContaining({ type: 'a2o', names: ['text'] })]);
});

test('parse fields silently ignores an a2o scope naming a collection that does not exist', () => {
	const result = parseFields(
		{
			parentCollection: 'blog_blocks',
			versioned: false,
			fields: ['item:nonexistent_collection.id'],
			query: { alias: {} },
		},
		{ schema: schemaM2A },
	);

	expect(result).toEqual([expect.objectContaining({ type: 'a2o', names: ['text'] })]);
});

test.each([
	['a field that does not exist', 'blog_blocks', 'nope:text.id'],
	['a field that does not exist without nested fields', 'blog_blocks', 'nope:text'],
	['an m2o field', 'text', 'author:users.name'],
	['a regular field', 'users', 'name:text.id'],
])('parse fields rejects the a2o scope syntax on %s', (_, parentCollection, field) => {
	expect(() =>
		parseFields({ parentCollection, versioned: false, fields: [field], query: { alias: {} } }, { schema: schemaM2A }),
	).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }));
});

test('parse fields skips an inactive collection that was only reached through an a2o wildcard', () => {
	const schema = withInactiveCollection('text');

	const result = parseFields(
		{
			parentCollection: 'blog_blocks',
			versioned: false,
			fields: ['item.*'],
			query: { alias: {} },
		},
		{ schema },
	);

	expect(result).toEqual([expect.objectContaining({ type: 'a2o', names: [] })]);
});

test.each([
	['o2m', '$FOLLOW(links,article_id)'],
	['o2a', '$FOLLOW(links,article_id,collection)'],
	['non-existent collection', '$FOLLOW(does_not_exist,article_id)'],
	['oversized', `$FOLLOW(${'a'.repeat(500)})`],
])('parse fields ignores an alias pointing to an implicit %s $FOLLOW relation', (_, follow) => {
	const result = parseFields(
		{
			parentCollection: 'articles',
			versioned: false,
			fields: ['id', 'x.*'],
			query: { alias: { x: follow } },
		},
		{ schema: schemaRelational },
	);

	expect(result).toEqual([expect.objectContaining({ type: 'field', name: 'id' })]);
});

test('parse fields marks the nodes that only come from wildcards as implicit', () => {
	const result = parseFields(
		{ fields: ['*', 'title', 'author.*', 'links.*'], parentCollection: 'articles', versioned: false, query: {} },
		{ schema: schemaRelational },
	);

	const implicit = Object.fromEntries(
		result.map((node) => [node.fieldKey, 'implicit' in node && node.implicit === true]),
	);

	expect(implicit).toEqual({ id: true, title: false, date: true, author: false, links: false, tags: true });
});

test('parse fields marks relations of *.* as implicit, unless a nested field is requested by name', () => {
	const result = parseFields(
		{ fields: ['*.*', 'author.name'], parentCollection: 'articles', versioned: false, query: {} },
		{ schema: schemaRelational },
	);

	const relations = result.filter((node) => node.type === 'm2o' || node.type === 'o2m');

	expect(relations.map((node) => [node.fieldKey, node.implicit === true])).toEqual([
		['author', false],
		['links', true],
		['tags', true],
	]);
});

test('parse fields keeps the regular field a nested relation of the same key takes the place of', () => {
	const result = parseFields(
		{ fields: ['id', 'author', 'author.name'], parentCollection: 'articles', versioned: false, query: {} },
		{ schema: schemaRelational },
	);

	expect(result.map((node) => [node.type, node.fieldKey])).toEqual([
		['field', 'id'],
		['field', 'author'],
		['m2o', 'author'],
	]);
});

test('parse fields marks the default sort of o2m relations', () => {
	const [defaulted, requested] = [{}, { links: { _sort: ['-id'] } }].map((deep) =>
		parseFields(
			{ fields: ['links.id'], parentCollection: 'articles', versioned: false, query: {}, deep },
			{ schema: schemaRelational },
		),
	);

	expect(defaulted![0]).toMatchObject({ type: 'o2m', query: { sort: ['id'] }, defaultSort: true });
	expect(requested![0]).toMatchObject({ type: 'o2m', query: { sort: ['-id'] } });
	expect(requested![0]).toMatchObject({ defaultSort: false });
});

test('parse fields sorts grouped o2m relations by their first group field', () => {
	const [node] = parseFields(
		{
			fields: ['links.id'],
			parentCollection: 'articles',
			versioned: false,
			query: {},
			deep: { links: { _group: ['url'] } },
		},
		{ schema: schemaRelational },
	);

	expect(node).toMatchObject({ type: 'o2m', query: { sort: ['url'], group: ['article_id', 'url'] } });
	expect(node).toMatchObject({ defaultSort: false });
});
