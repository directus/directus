import { SchemaBuilder } from '@directus/schema-builder';
import type { SchemaOverview } from '@directus/types';
import { getRelation } from '@directus/utils';
import { describe, expect, test, vi } from 'vitest';
import { parseJsonFunction } from '../../helpers/fn/json/parse-function.js';
import { convertWildcards } from './convert-wildcards.js';

vi.mock('../../helpers/fn/json/parse-function.js');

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
		c.field('tags').m2m('tags');
	})
	.collection('users', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.build();

const schemaInactiveRelated = (() => {
	const built = new SchemaBuilder()
		.collection('articles', (c) => {
			c.field('id').id();
			c.field('title').string();
			c.field('author').m2o('users');
			c.field('editor').m2o('editors');
			c.field('links').o2m('links', 'article_id');
		})
		.collection('users', (c) => {
			c.field('id').id();
		})
		.collection('editors', (c) => {
			c.field('id').id();
		})
		.build();

	const inactive = (collection: string) => ({ ...built.collections[collection]!, status: 'inactive' });

	return {
		...built,
		collections: { ...built.collections, editors: inactive('editors'), links: inactive('links') },
	} as SchemaOverview;
})();

describe('fields that are not expanded', () => {
	test('should keep them as they are, whether they exist or not', () => {
		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['title', 'invalid'], alias: {}, backlink: true },
			{ schema },
		);

		expect(fields).toEqual(['title', 'invalid']);
	});

	test('should keep nested wildcards for the related collection to expand', () => {
		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['author.*'], alias: {}, backlink: true },
			{ schema: schemaRelational },
		);

		expect(fields).toEqual(['author.*']);
	});
});

describe('*', () => {
	test('should expand to all fields', () => {
		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['*'], alias: {}, backlink: true },
			{ schema },
		);

		expect(fields).toEqual(['id', 'title', 'date']);
	});

	test('should expand to aliases of fields, read directly or through a function', () => {
		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['*'], alias: { plain: 'id', year: 'year(date)' }, backlink: true },
			{ schema },
		);

		expect(fields).toEqual(['id', 'title', 'date', 'plain', 'year']);
	});

	test('should expand to json aliases of fields', () => {
		vi.mocked(parseJsonFunction).mockReturnValueOnce({ field: 'title', path: '.color' });

		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['*'], alias: { color: 'json(title, color)' }, backlink: true },
			{ schema },
		);

		expect(fields).toEqual(['id', 'title', 'date', 'color']);
	});

	test("should leave out aliases of missing fields and json aliases that can't be parsed", () => {
		vi.mocked(parseJsonFunction).mockImplementationOnce(() => {
			throw new Error();
		});

		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['*'], alias: { missing: 'invalid', broken: 'json(title)' }, backlink: true },
			{ schema },
		);

		expect(fields).toEqual(['id', 'title', 'date']);
	});

	test('should expand without aliases when alias is null', () => {
		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['*'], alias: null, backlink: true },
			{ schema },
		);

		expect(fields).toEqual(['id', 'title', 'date']);
	});

	test('should leave out o2m relations to inactive collections, but keep the foreign keys of m2o ones', () => {
		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['*'], alias: {}, backlink: true },
			{ schema: schemaInactiveRelated },
		);

		expect(fields).toEqual(['id', 'title', 'author', 'editor']);
	});
});

describe('*.*', () => {
	test('should expand relations to their fields and keep the other fields', () => {
		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['*.*'], alias: {}, backlink: true },
			{ schema: schemaRelational },
		);

		expect(fields).toEqual(['author.*', 'tags.*', 'id', 'title', 'date']);
	});

	test('should expand relations as deep as the wildcards go', () => {
		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['*.*.*'], alias: {}, backlink: true },
			{ schema: schemaRelational },
		);

		expect(fields).toEqual(['author.*.*', 'tags.*.*', 'id', 'title', 'date']);
	});

	test('should expand to aliases, and aliases of relations to their fields', () => {
		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['*.*'], alias: { plain: 'title', writer: 'author' }, backlink: true },
			{ schema: schemaRelational },
		);

		expect(fields).toEqual(['author.*', 'tags.*', 'id', 'title', 'date', 'plain', 'writer.*']);
	});

	test("should leave out aliases of missing fields and json aliases that can't be parsed", () => {
		vi.mocked(parseJsonFunction).mockImplementationOnce(() => {
			throw new Error();
		});

		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['*.*'], alias: { missing: 'invalid', broken: 'json(title)' }, backlink: true },
			{ schema: schemaRelational },
		);

		expect(fields).toEqual(['author.*', 'tags.*', 'id', 'title', 'date']);
	});

	test('should expand without aliases when alias is null', () => {
		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['*.*'], alias: null, backlink: true },
			{ schema: schemaRelational },
		);

		expect(fields).toEqual(['author.*', 'tags.*', 'id', 'title', 'date']);
	});

	test('should expand only relations to active collections, and keep the foreign keys of other m2o relations', () => {
		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['*.*'], alias: {}, backlink: true },
			{ schema: schemaInactiveRelated },
		);

		expect(fields).toEqual(['author.*', 'id', 'title', 'editor']);
	});

	describe('backlink', () => {
		const parentRelation = getRelation(schemaRelational.relations, 'articles', 'tags')!;

		test('should expand the relation back to the parent when true', () => {
			const { fields } = convertWildcards(
				{ collection: 'articles_tags_junction', fields: ['*.*'], alias: {}, backlink: true },
				{ schema: schemaRelational, parentRelation },
			);

			expect(fields).toEqual(['articles_id.*', 'tags_id.*', 'id']);
		});

		test('should keep the relation back to the parent unexpanded when false', () => {
			const { fields } = convertWildcards(
				{ collection: 'articles_tags_junction', fields: ['*.*'], alias: {}, backlink: false },
				{ schema: schemaRelational, parentRelation },
			);

			expect(fields).toEqual(['tags_id.*', 'id', 'articles_id']);
		});
	});
});

describe('versioned', () => {
	const versionFields = [
		'directus_version.id',
		'directus_version.name',
		'directus_version.type',
		'directus_version.date_created',
		'directus_version.date_updated',
		'directus_version.user_created',
		'directus_version.user_updated',
	];

	test('should expand * to directus_version as well', () => {
		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['*'], alias: {}, backlink: true, versioned: true },
			{ schema },
		);

		expect(fields).toEqual(['id', 'title', 'date', 'directus_version']);
	});

	test('should expand *.* to the version system fields as well', () => {
		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['*.*'], alias: {}, backlink: true, versioned: true },
			{ schema: schemaRelational },
		);

		expect(fields).toEqual(['author.*', 'tags.*', 'id', 'title', 'date', ...versionFields]);
	});

	test('should expand directus_version.* to the version system fields', () => {
		const { fields } = convertWildcards(
			{ collection: 'articles', fields: ['directus_version.*'], alias: {}, backlink: true, versioned: true },
			{ schema },
		);

		expect(fields).toEqual(versionFields);
	});
});

describe('implicit', () => {
	test('should include what * expands to', () => {
		const { implicit } = convertWildcards(
			{ collection: 'articles', fields: ['*'], alias: { alias: 'id' }, backlink: true },
			{ schema },
		);

		expect([...implicit]).toEqual(['id', 'title', 'date', 'alias']);
	});

	test('should include what *.* expands to', () => {
		const { implicit } = convertWildcards(
			{ collection: 'articles', fields: ['*.*'], alias: { alias: 'title' }, backlink: true },
			{ schema: schemaRelational },
		);

		expect([...implicit]).toEqual(['author.*', 'tags.*', 'id', 'title', 'date', 'alias']);
	});

	test('should exclude what is requested by name as well, including relations with a nested wildcard', () => {
		const { implicit } = convertWildcards(
			{ collection: 'articles', fields: ['*.*', 'title', 'author.*'], alias: {}, backlink: true },
			{ schema: schemaRelational },
		);

		expect([...implicit]).toEqual(['tags.*', 'id', 'date']);
	});

	test('should be empty without wildcards', () => {
		const { implicit } = convertWildcards(
			{ collection: 'articles', fields: ['id', 'title'], alias: {}, backlink: true },
			{ schema },
		);

		expect(implicit.size).toBe(0);
	});
});
