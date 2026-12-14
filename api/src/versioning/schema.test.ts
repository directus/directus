import { SchemaBuilder } from '@directus/schema-builder';
import knex from 'knex';
import { MockClient } from 'knex-mock-client';
import { describe, expect, test } from 'vitest';
import { withVersioning } from '../test-utils/versioning.js';
import { getA2ORelatedCollection, getUnionSchema } from './schema.js';

// The database helpers derive the dialect from the class name of the client
const db = knex.default({ client: class Client_PG extends MockClient {} });

const schema = withVersioning(
	db,
	new SchemaBuilder()
		.collection('articles', (c) => {
			c.field('id').id();
			c.field('author').m2o('authors');
		})
		.options({ versioning: true })
		.collection('authors', (c) => {
			c.field('id').id();
		})
		.collection('categories', (c) => {
			c.field('id').id();
		})
		.collection('directus_shadow_articles', (c) => {
			c.field('version_id').id();
			c.field('id').integer();
			c.field('version_ref_author').m2o('directus_shadow_authors');
		})
		.collection('directus_shadow_authors', (c) => {
			c.field('version_id').id();
		})
		.build(),
);

describe('createCollectionVersioning', () => {
	test('moves version tables and their relations to the reads of their collection', () => {
		const reads = schema.versioning!;

		expect(Object.keys(schema.collections)).toEqual(['articles', 'authors', 'categories']);
		expect(schema.relations.map((relation) => relation.collection)).toEqual(['articles']);

		expect(reads['articles']!.shadow?.collection).toBe('directus_shadow_articles');
		expect(reads['articles']!.shadow?.primary).toBe('version_id');
		expect(reads['authors']!.shadow?.collection).toBe('directus_shadow_authors');
		expect(reads['categories']!.shadow).toBeNull();

		expect(reads['articles']!.tableRelations.map((relation) => relation.field)).toEqual(['version_ref_author']);
		expect(reads['authors']!.tableRelations).toEqual([]);
	});

	test('adds the union collection of every collection', () => {
		const reads = schema.versioning!;

		expect(Object.keys(reads)).toEqual(['articles', 'authors', 'categories']);

		const articles = reads['articles']!;

		expect(articles.union.collection).toBe('directus_union_articles');
		expect(articles.union.primary).toBe('id');
		expect(articles.union.fields['version_ref_author']).toBeDefined();

		expect(articles.relations).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ collection: 'directus_union_articles', field: 'author' }),
				expect.objectContaining({
					collection: 'directus_union_articles',
					field: 'version_ref_author',
					related_collection: 'directus_shadow_authors',
				}),
			]),
		);

		expect(reads['authors']!.relations).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ collection: 'articles', related_collection: 'directus_union_authors' }),
			]),
		);
	});
});

describe('versioning of a collection', () => {
	test('describes the union collection of a versioned collection', () => {
		const versioning = schema.versioning!['articles']!;

		expect(versioning).toMatchObject({
			union: { collection: 'directus_union_articles' },
			shadow: { collection: 'directus_shadow_articles' },
			link: null,
		});

		expect(versioning.referenceFields).toEqual(['version_ref_author']);
		expect(versioning.references).toEqual({ author: 'version_ref_author' });
	});

	test('is shared by the merged schemas', () => {
		expect(getUnionSchema(schema).versioning!['articles']).toBe(schema.versioning!['articles']);
	});

	test('has no versioning for version tables', () => {
		expect(schema.versioning!['directus_shadow_articles']).toBeUndefined();
	});

	test('reads collections without version tables as live items only', () => {
		const versioning = schema.versioning!['categories']!;

		expect(versioning).toMatchObject({ shadow: null, link: null });
		expect(versioning.referenceFields).toEqual([]);
		expect(versioning.references).toEqual({});
	});
});

describe('getUnionSchema', () => {
	test('merges the version tables and union collections once', () => {
		const unionSchema = getUnionSchema(schema);

		expect(unionSchema.collections['directus_shadow_articles']).toBeDefined();
		expect(unionSchema.collections['directus_union_articles']).toBeDefined();
		expect(getUnionSchema(schema)).toBe(unionSchema);
		expect(getUnionSchema(unionSchema)).toBe(unionSchema);
	});

	test('keeps the relations of the project ahead of the ones of the union collections', () => {
		const unionSchema = getUnionSchema(schema);

		const author = unionSchema.relations.find(
			(relation) => relation.collection === 'articles' && relation.field === 'author',
		);

		expect(author?.related_collection).toBe('authors');
	});
});

describe('a2o version references', () => {
	const a2oSchema = withVersioning(
		db,
		new SchemaBuilder()
			.collection('posts', (c) => {
				c.field('id').id();
				c.field('collection').string();
				c.field('item').a2o(['authors', 'categories']);
			})
			.options({ versioning: true })
			.collection('authors', (c) => {
				c.field('id').id();
			})
			.collection('categories', (c) => {
				c.field('id').id();
			})
			.collection('directus_shadow_posts', (c) => {
				c.field('version_id').id();
				c.field('id').integer();
				c.field('collection').string();
				c.field('item').string();
				c.field('version_ref_item').integer();
			})
			.collection('directus_shadow_authors', (c) => {
				c.field('version_id').id();
			})
			.build(),
	);

	const reference = a2oSchema.versioning!['posts']!.relations.find(
		(relation) => relation.field === 'version_ref_item',
	)!;

	test('is an a2o relation of the union collection to the versioned related collections', () => {
		expect(reference).toMatchObject({
			collection: 'directus_union_posts',
			related_collection: null,
			meta: { one_collection_field: 'collection', one_allowed_collections: ['authors'] },
		});
	});

	test('joins the shadow table of the related collection', () => {
		expect(getA2ORelatedCollection(a2oSchema, reference, 'authors')).toBe('directus_shadow_authors');
	});

	test('throws for related collections without versions', () => {
		expect(() => getA2ORelatedCollection(a2oSchema, reference, 'categories')).toThrow(
			'"version_ref_item" doesn\'t reference versions of "categories"',
		);
	});

	test('joins the related collection itself for other a2o relations', () => {
		const item = a2oSchema.relations.find((relation) => relation.field === 'item')!;

		expect(getA2ORelatedCollection(a2oSchema, item, 'categories')).toBe('categories');
	});
});
