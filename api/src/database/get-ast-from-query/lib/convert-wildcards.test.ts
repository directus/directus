import { SchemaBuilder } from '@directus/schema-builder';
import { getRelation } from '@directus/utils';
import { describe, expect, test } from 'vitest';
import { convertWildcards } from './convert-wildcards.js';

const schema = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('date').dateTime();
	})
	.build();

test('converting nothing', () => {
	const { fields: result } = convertWildcards(
		{ collection: 'articles', fields: [], alias: {}, backlink: true },
		{ schema },
	);

	expect(result).toEqual([]);
});

test('converting * to all fields', () => {
	const { fields: result } = convertWildcards(
		{ collection: 'articles', fields: ['*'], alias: {}, backlink: true },
		{ schema },
	);

	expect(result).toEqual(['id', 'title', 'date']);
});

test('converting invalid field', () => {
	const { fields: result } = convertWildcards(
		{ collection: 'articles', fields: ['invalid'], alias: {}, backlink: true },
		{ schema },
	);

	expect(result).toEqual(['invalid']);
});

test('converting * with alias set to null', () => {
	const { fields: result } = convertWildcards(
		{ collection: 'articles', fields: ['*'], alias: null, backlink: true },
		{ schema },
	);

	expect(result).toEqual(['id', 'title', 'date']);
});

test('converting alias field', () => {
	const { fields: result } = convertWildcards(
		{ collection: 'articles', fields: ['*'], alias: { alias: 'id' }, backlink: true },
		{ schema },
	);

	expect(result).toEqual(['id', 'title', 'date', 'alias']);
});

test('converting invalid alias field', () => {
	const { fields: result } = convertWildcards(
		{ collection: 'articles', fields: ['*'], alias: { alias: 'invalid' }, backlink: true },
		{ schema },
	);

	expect(result).toEqual(['id', 'title', 'date']);
});

const schemaRelational = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('date').dateTime();
		c.field('author').m2o('users');
		c.field('tags').m2m('tags');
	})
	.collection('users', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.build();

test('converting *.*', () => {
	const { fields: result } = convertWildcards(
		{ collection: 'articles', fields: ['*.*'], alias: {}, backlink: true },
		{ schema: schemaRelational },
	);

	expect(result).toEqual(['author.*', 'tags.*', 'id', 'title', 'date']);
});

test('converting *.*.*', () => {
	const { fields: result } = convertWildcards(
		{ collection: 'articles', fields: ['*.*.*'], alias: {}, backlink: true },
		{ schema: schemaRelational },
	);

	expect(result).toEqual(['author.*.*', 'tags.*.*', 'id', 'title', 'date']);
});

test('converting *.* and alias', () => {
	const { fields: result } = convertWildcards(
		{ collection: 'articles', fields: ['*.*'], alias: { alias: 'title' }, backlink: true },
		{ schema: schemaRelational },
	);

	expect(result).toEqual(['author.*', 'tags.*', 'id', 'title', 'date', 'alias']);
});

test('converting alias as year(date)', () => {
	const { fields: result } = convertWildcards(
		{ collection: 'articles', fields: ['*.*'], alias: { alias: 'year(date)' }, backlink: true },
		{ schema: schemaRelational },
	);

	expect(result).toEqual(['author.*', 'tags.*', 'id', 'title', 'date', 'alias']);
});

test('converting year(alias) as date', () => {
	const { fields: result } = convertWildcards(
		{ collection: 'articles', fields: ['*.*'], alias: { 'year(alias)': 'date' }, backlink: true },
		{ schema: schemaRelational },
	);

	expect(result).toEqual(['author.*', 'tags.*', 'id', 'title', 'date', 'year(alias)']);
});

test('backlink set to true', () => {
	const { fields: result } = convertWildcards(
		{ collection: 'articles_tags_junction', fields: ['*.*'], alias: {}, backlink: true },
		{
			schema: schemaRelational,
			parentRelation: getRelation(schemaRelational.relations, 'articles', 'tags')!,
		},
	);

	expect(result).toEqual(['articles_id.*', 'tags_id.*', 'id']);
});

test('backlink set to false', () => {
	const { fields: result } = convertWildcards(
		{ collection: 'articles_tags_junction', fields: ['*.*'], alias: {}, backlink: false },
		{
			schema: schemaRelational,
			parentRelation: getRelation(schemaRelational.relations, 'articles', 'tags')!,
		},
	);

	expect(result).toEqual(['tags_id.*', 'id', 'articles_id']);
});

/** `links` is inactive, so it's absent from `collections` while its relations stay behind */
const schemaInactiveRelated = (() => {
	const built = new SchemaBuilder()
		.collection('articles', (c) => {
			c.field('id').id();
			c.field('title').string();
			c.field('author').m2o('users');
			c.field('links').o2m('links', 'article_id');
		})
		.collection('users', (c) => {
			c.field('id').id();
			c.field('name').string();
		})
		.build();

	delete (built.collections as Record<string, unknown>)['links'];

	return built;
})();

test('converting * drops an o2m alias whose collection is gone, but keeps an m2o foreign key', () => {
	const { fields: result } = convertWildcards(
		{ collection: 'articles', fields: ['*'], alias: {}, backlink: true },
		{ schema: schemaInactiveRelated },
	);

	expect(result).toEqual(['id', 'title', 'author']);
});

test('converting *.* drops an o2m alias whose collection is gone, but still expands a live relation', () => {
	const { fields: result } = convertWildcards(
		{ collection: 'articles', fields: ['*.*'], alias: {}, backlink: true },
		{ schema: schemaInactiveRelated },
	);

	expect(result).toEqual(['author.*', 'id', 'title']);
});

describe('implicit', () => {
	test('includes the fields * expands to', () => {
		const { implicit } = convertWildcards(
			{ collection: 'articles', fields: ['*'], alias: { alias: 'id' }, backlink: true },
			{ schema },
		);

		expect([...implicit]).toEqual(['id', 'title', 'date', 'alias']);
	});

	test('excludes the fields requested by name as well', () => {
		const { implicit } = convertWildcards(
			{ collection: 'articles', fields: ['*', 'title'], alias: {}, backlink: true },
			{ schema },
		);

		expect([...implicit]).toEqual(['id', 'date']);
	});

	test('includes the relations and fields *.* expands to, but not its aliases', () => {
		const { implicit } = convertWildcards(
			{ collection: 'articles', fields: ['*.*'], alias: { alias: 'title' }, backlink: true },
			{ schema: schemaRelational },
		);

		expect([...implicit]).toEqual(['author.*', 'tags.*', 'id', 'title', 'date']);
	});

	test('is empty without wildcards', () => {
		const { implicit } = convertWildcards(
			{ collection: 'articles', fields: ['id', 'title'], alias: {}, backlink: true },
			{ schema },
		);

		expect(implicit.size).toBe(0);
	});
});
