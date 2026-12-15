import { SchemaBuilder } from '@directus/schema-builder';
import type { SchemaOverview } from '@directus/types';
import { getRelation } from '@directus/utils';
import { describe, expect, test } from 'vitest';
import type { Access } from '../../../services/items.js';
import { parseFields } from './parse-fields.js';

/** Access with a single read rule on the collection, allowing the given fields */
function accessTo(collection: string, fields: string[]): Access {
	return new Map([[collection, { read: [{ filter: {}, fields: new Set(fields) }] }]]);
}

const schema = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('date').dateTime();
	})
	.build();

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

const schemaWithJson = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('date').dateTime();
		c.field('metadata').json();
	})
	.build();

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

describe('parseFields', () => {
	describe('fields', () => {
		test('should return no children without any fields', () => {
			const result = parseFields(
				{ fields: [], parentCollection: 'articles', versioned: false, query: {} },
				{ schema, access: null },
			);

			expect(result).toEqual([]);
		});

		test('should return no children when the fields are null', () => {
			const result = parseFields(
				{ fields: null, parentCollection: 'articles', versioned: false, query: {} },
				{ schema, access: null },
			);

			expect(result).toEqual([]);
		});

		test('should parse regular fields', () => {
			const result = parseFields(
				{ fields: ['id', 'title'], parentCollection: 'articles', versioned: false, query: {} },
				{ schema, access: null },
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

		test('should resolve the alias of a field', () => {
			const result = parseFields(
				{ fields: ['heading'], parentCollection: 'articles', versioned: false, query: { alias: { heading: 'title' } } },
				{ schema, access: null },
			);

			expect(result).toEqual([{ type: 'field', name: 'title', fieldKey: 'heading', alias: true, whenCase: [] }]);
		});

		test('should preserve the requested field order when a relational field is placed between direct fields (#25521)', () => {
			const result = parseFields(
				{ fields: ['id', 'author.name', 'title'], parentCollection: 'articles', versioned: false, query: {} },
				{ schema: schemaRelational, access: null },
			);

			expect(result.map((node) => node.fieldKey)).toEqual(['id', 'author', 'title']);
		});

		test('should drop nested fields of fields that are not relations or do not exist', () => {
			const result = parseFields(
				{ fields: ['id', 'title.length', 'nope.id'], parentCollection: 'articles', versioned: false, query: {} },
				{ schema: schemaRelational, access: null },
			);

			expect(result.map((node) => [node.type, node.fieldKey])).toEqual([['field', 'id']]);
		});
	});

	describe('functions', () => {
		test('should parse the year function', () => {
			const result = parseFields(
				{ fields: ['id', 'year(date)'], parentCollection: 'articles', versioned: false, query: {} },
				{ schema, access: null },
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

		test('should parse a direct json function', () => {
			const result = parseFields(
				{ fields: ['id', 'json(metadata, color)'], parentCollection: 'articles', versioned: false, query: {} },
				{ schema: schemaWithJson, access: null },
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

		test('should parse a json function with a nested path', () => {
			const result = parseFields(
				{
					fields: ['id', 'json(metadata, user.name)', 'title'],
					parentCollection: 'articles',
					versioned: false,
					query: {},
				},
				{ schema: schemaWithJson, access: null },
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

		test('should distinguish a json function from relational fields', () => {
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
				{ schema: schemaWithBoth, access: null },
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

		test('should parse the count function on an o2m field', () => {
			const result = parseFields(
				{ fields: ['count(links)'], parentCollection: 'articles', versioned: false, query: {} },
				{ schema: schemaRelational, access: null },
			);

			expect(result).toEqual([
				{
					type: 'functionField',
					name: 'count(links)',
					fieldKey: 'count(links)',
					query: {},
					relatedCollection: 'links',
					whenCase: [],
					cases: [],
				},
			]);
		});

		test('should parse the count function on a regular field', () => {
			const result = parseFields(
				{ fields: ['count(id)'], parentCollection: 'articles', versioned: false, query: {} },
				{ schema: schemaRelational, access: null },
			);

			expect(result).toEqual([{ type: 'field', name: 'count(id)', fieldKey: 'count(id)', alias: false, whenCase: [] }]);
		});
	});

	describe('wildcards', () => {
		test('should expand *.*.*', () => {
			const result = parseFields(
				{ fields: ['*.*.*'], parentCollection: 'articles', versioned: false, query: {} },
				{ schema: schemaRelational, access: null },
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

		test('should expand links.*.* with backlinks disabled', () => {
			const result = parseFields(
				{ fields: ['links.*.*'], parentCollection: 'articles', versioned: false, query: { backlink: false } },
				{ schema: schemaRelational, access: null },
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
					versioned: false,
					whenCase: [],
				},
			]);
		});
	});

	describe('m2o', () => {
		test('should parse an m2o relation', () => {
			const result = parseFields(
				{ fields: ['id', 'author.name'], parentCollection: 'articles', versioned: false, query: {} },
				{ schema: schemaRelational, access: null },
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

		test('should parse an m2o field without nested fields as a regular field', () => {
			const result = parseFields(
				{ fields: ['author'], parentCollection: 'articles', versioned: false, query: {} },
				{ schema: schemaRelational, access: null },
			);

			expect(result).toEqual([{ type: 'field', name: 'author', fieldKey: 'author', alias: false, whenCase: [] }]);
		});

		test('should replace the regular field of an m2o that is requested with nested fields as well', () => {
			const result = parseFields(
				{ fields: ['id', 'author', 'author.name'], parentCollection: 'articles', versioned: false, query: {} },
				{ schema: schemaRelational, access: null },
			);

			expect(result.map((node) => [node.type, node.fieldKey])).toEqual([
				['field', 'id'],
				['m2o', 'author'],
			]);
		});

		test('should resolve the alias of a relation', () => {
			const result = parseFields(
				{
					fields: ['writer.name'],
					parentCollection: 'articles',
					versioned: false,
					query: { alias: { writer: 'author' } },
				},
				{ schema: schemaRelational, access: null },
			);

			expect(result).toEqual([
				expect.objectContaining({
					type: 'm2o',
					name: 'users',
					fieldKey: 'writer',
					relation: getRelation(schemaRelational.relations, 'articles', 'author'),
					children: [{ type: 'field', name: 'name', fieldKey: 'name', alias: false, whenCase: [] }],
				}),
			]);
		});

		test('should apply the deep query of an m2o relation', () => {
			const [node] = parseFields(
				{
					fields: ['author.name'],
					parentCollection: 'articles',
					versioned: false,
					query: {},
					deep: { author: { _filter: { name: { _eq: 'a' } } } },
				},
				{ schema: schemaRelational, access: null },
			);

			expect(node).toMatchObject({ type: 'm2o', query: { filter: { name: { _eq: 'a' } } } });
		});

		test('should resolve the aliases of nested fields from the deep query', () => {
			const [node] = parseFields(
				{
					fields: ['author.n'],
					parentCollection: 'articles',
					versioned: false,
					query: {},
					deep: { author: { _alias: { n: 'name' } } },
				},
				{ schema: schemaRelational, access: null },
			);

			expect(node).toMatchObject({
				type: 'm2o',
				children: [{ type: 'field', name: 'name', fieldKey: 'n', alias: true, whenCase: [] }],
			});
		});
	});

	describe('o2m', () => {
		test('should parse an o2m relation', () => {
			const result = parseFields(
				{ fields: ['id', 'links.id'], parentCollection: 'articles', versioned: false, query: {} },
				{ schema: schemaRelational, access: null },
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
					whenCase: [],
				},
			]);
		});

		test('should parse an o2m field without nested fields', () => {
			const result = parseFields(
				{ fields: ['links'], parentCollection: 'articles', versioned: false, query: {} },
				{ schema: schemaRelational, access: null },
			);

			expect(result).toEqual([
				expect.objectContaining({ type: 'o2m', fieldKey: 'links', name: 'links', children: [] }),
			]);
		});

		test('should apply the deep query of an o2m relation', () => {
			const [node] = parseFields(
				{
					fields: ['links.id'],
					parentCollection: 'articles',
					versioned: false,
					query: {},
					deep: { links: { _filter: { id: { _gt: 1 } }, _limit: 5, _sort: ['-id'] } },
				},
				{ schema: schemaRelational, access: null },
			);

			expect(node).toMatchObject({ type: 'o2m', query: { filter: { id: { _gt: 1 } }, limit: 5, sort: ['-id'] } });
		});

		test('should pass the deep query of nested relations on to their level', () => {
			const [node] = parseFields(
				{
					fields: ['links.article_id.title'],
					parentCollection: 'articles',
					versioned: false,
					query: {},
					deep: { links: { article_id: { _filter: { title: { _eq: 'a' } } } } },
				},
				{ schema: schemaRelational, access: null },
			);

			expect(node).toMatchObject({
				type: 'o2m',
				query: { sort: ['id'] },
				children: [{ type: 'm2o', fieldKey: 'article_id', query: { filter: { title: { _eq: 'a' } } } }],
			});
		});

		test('should prefix the group with the foreign key, after the sort is picked', () => {
			const [node] = parseFields(
				{
					fields: ['links.id'],
					parentCollection: 'articles',
					versioned: false,
					query: {},
					deep: { links: { _group: ['url'] } },
				},
				{ schema: schemaRelational, access: null },
			);

			expect(node).toMatchObject({ type: 'o2m', query: { sort: ['url'], group: ['article_id', 'url'] } });
		});
	});

	describe('m2m', () => {
		test('should parse an m2m relation', () => {
			const result = parseFields(
				{ fields: ['id', 'tags.tags_id.id'], parentCollection: 'articles', versioned: false, query: {} },
				{ schema: schemaRelational, access: null },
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
					whenCase: [],
				},
			]);
		});
	});

	describe('a2o', () => {
		test('should parse an aliased m2o nested inside an m2a block (#27772)', () => {
			const result = parseFields(
				{
					parentCollection: 'blog_blocks',
					versioned: false,
					fields: ['item:text.a.name'],
					query: { alias: {} },
					deep: { 'item:text': { _alias: { a: 'author' } } },
				},
				{ schema: schemaM2A, access: null },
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

		test('should parse a non-aliased m2o nested inside an m2a block', () => {
			const result = parseFields(
				{
					parentCollection: 'blog_blocks',
					versioned: false,
					fields: ['item:text.author.name'],
					query: { alias: {} },
					deep: {},
				},
				{ schema: schemaM2A, access: null },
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

		test('should apply the deep query of every related collection', () => {
			const [node] = parseFields(
				{
					parentCollection: 'blog_blocks',
					versioned: false,
					fields: ['item:text.id'],
					query: { alias: {} },
					deep: { 'item:text': { _limit: 2 } },
				},
				{ schema: schemaM2A, access: null },
			);

			expect(node).toMatchObject({ type: 'a2o', names: ['text'], query: { text: { limit: 2 } } });
		});

		test('should keep an inactive collection named through the scope syntax, for validateAst to reject', () => {
			const schema = withInactiveCollection('text');

			const result = parseFields(
				{
					parentCollection: 'blog_blocks',
					versioned: false,
					fields: ['item:text.id'],
					query: { alias: {} },
				},
				{ schema, access: null },
			);

			// validateAst throws COLLECTION_INACTIVE for it
			expect(result).toEqual([expect.objectContaining({ type: 'a2o', names: ['text'] })]);
		});

		test('should silently ignore a scope naming a collection that does not exist', () => {
			const result = parseFields(
				{
					parentCollection: 'blog_blocks',
					versioned: false,
					fields: ['item:nonexistent_collection.id'],
					query: { alias: {} },
				},
				{ schema: schemaM2A, access: null },
			);

			expect(result).toEqual([expect.objectContaining({ type: 'a2o', names: ['text'] })]);
		});

		test.each([
			['a field that does not exist', 'blog_blocks', 'nope:text.id'],
			['a field that does not exist without nested fields', 'blog_blocks', 'nope:text'],
			['an m2o field', 'text', 'author:users.name'],
			['an o2m field', 'blog', 'blocks:text.id'],
			['a regular field', 'users', 'name:text.id'],
		])('should reject the scope syntax on %s', (_, parentCollection, field) => {
			expect(() =>
				parseFields(
					{ parentCollection, versioned: false, fields: [field], query: { alias: {} } },
					{ schema: schemaM2A, access: null },
				),
			).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }));
		});

		test('should skip an inactive collection that was only reached through a wildcard', () => {
			const schema = withInactiveCollection('text');

			const result = parseFields(
				{
					parentCollection: 'blog_blocks',
					versioned: false,
					fields: ['item.*'],
					query: { alias: {} },
				},
				{ schema, access: null },
			);

			expect(result).toEqual([expect.objectContaining({ type: 'a2o', names: [] })]);
		});
	});

	describe('implicit relations', () => {
		test.each([
			['o2m', '$FOLLOW(links,article_id)'],
			['o2a', '$FOLLOW(links,article_id,collection)'],
			['non-existent collection', '$FOLLOW(does_not_exist,article_id)'],
			['oversized', `$FOLLOW(${'a'.repeat(500)})`],
		])('should ignore an alias pointing to an implicit %s $FOLLOW relation', (_, follow) => {
			const result = parseFields(
				{
					parentCollection: 'articles',
					versioned: false,
					fields: ['id', 'x.*'],
					query: { alias: { x: follow } },
				},
				{ schema: schemaRelational, access: null },
			);

			expect(result).toEqual([expect.objectContaining({ type: 'field', name: 'id' })]);
		});
	});

	describe('read access', () => {
		test('should expand * to the readable fields', () => {
			const result = parseFields(
				{ fields: ['*'], parentCollection: 'articles', versioned: false, query: {} },
				{ schema, access: accessTo('articles', ['id', 'title']) },
			);

			expect(result.map((node) => node.fieldKey)).toEqual(['id', 'title']);
		});

		test('should skip m2o and o2m relations to collections without read access', () => {
			const result = parseFields(
				{ fields: ['id', 'author.name', 'links.id'], parentCollection: 'articles', versioned: false, query: {} },
				{
					schema: schemaRelational,
					access: new Map([
						['articles', { read: [{ filter: {}, fields: new Set(['*']) }] }],
						['links', { read: [{ filter: {}, fields: new Set(['*']) }] }],
					]),
				},
			);

			expect(result.map((node) => [node.type, node.fieldKey])).toEqual([
				['field', 'id'],
				['o2m', 'links'],
			]);
		});

		test('should keep the foreign key of an m2o to a collection without read access', () => {
			const result = parseFields(
				{ fields: ['author', 'author.name'], parentCollection: 'articles', versioned: false, query: {} },
				{ schema: schemaRelational, access: accessTo('articles', ['*']) },
			);

			expect(result.map((node) => [node.type, node.fieldKey])).toEqual([['field', 'author']]);
		});

		test('should keep a relation to a collection with read access to only its shadow table on versioned reads', () => {
			const schema = {
				...schemaRelational,
				versioning: { users: { shadow: { collection: 'directus_shadow_users' } } },
			} as unknown as SchemaOverview;

			const parse = (versioned: boolean) =>
				parseFields(
					{ fields: ['author.name'], parentCollection: 'articles', versioned, query: {} },
					{
						schema,
						access: new Map([
							['articles', { read: [{ filter: {}, fields: new Set(['*']) }] }],
							['directus_shadow_users', { read: [{ filter: {}, fields: new Set(['*']) }] }],
						]),
					},
				);

			expect(parse(true).map((node) => node.type)).toEqual(['m2o']);
			expect(parse(false)).toEqual([]);
		});

		test('should drop the related collections of an a2o relation without read access', () => {
			const result = parseFields(
				{ parentCollection: 'blog_blocks', versioned: false, fields: ['item.id'], query: { alias: {} } },
				{ schema: schemaM2A, access: accessTo('blog_blocks', ['*']) },
			);

			expect(result).toEqual([expect.objectContaining({ type: 'a2o', names: [] })]);
		});

		test('should keep an inactive collection named through the scope syntax without read access, for validateAst to reject', () => {
			const result = parseFields(
				{ parentCollection: 'blog_blocks', versioned: false, fields: ['item:text.id'], query: { alias: {} } },
				{ schema: withInactiveCollection('text'), access: accessTo('blog_blocks', ['*']) },
			);

			// validateAst throws a forbidden error for it, as the user has no access to the inactive collection
			expect(result).toEqual([expect.objectContaining({ type: 'a2o', names: ['text'] })]);
		});
	});
});
