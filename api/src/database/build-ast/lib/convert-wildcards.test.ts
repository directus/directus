import { SchemaBuilder } from '@directus/schema-builder';
import { getRelation } from '@directus/utils';
import { describe, expect, test } from 'vitest';
import { toRule } from '../../../__utils__/access.js';
import type { Access } from '../../../permissions/types.js';
import { convertWildcards } from './convert-wildcards.js';

/** Access with a single read rule on the collection, allowing the given fields */
function accessTo(collection: string, fields: string[]): Access {
	return { read: new Map([[collection, [toRule({ fields })]]]) };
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
		c.field('tags').m2m('tags');
	})
	.collection('users', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.build();

const schemaJson = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('metadata').json();
	})
	.build();

describe('convertWildcards', () => {
	describe('permissions', () => {
		test('returns nothing without any permissions', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: [], alias: {}, backlink: true } },
				{ schema, access: accessTo('articles', []) },
			);

			expect(result).toEqual([]);
		});

		test('returns nothing when the fields are null', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: null, alias: {}, backlink: true } },
				{ schema, access: null },
			);

			expect(result).toEqual([]);
		});

		test('drops * without any permissions', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['*'], alias: {}, backlink: true } },
				{ schema, access: accessTo('articles', []) },
			);

			expect(result).toEqual([]);
		});

		test('drops * without any permissions when alias is null', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['*'], alias: null, backlink: true } },
				{ schema, access: accessTo('articles', []) },
			);

			expect(result).toEqual([]);
		});

		test('expands * to every field with * permissions', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['*'], alias: {}, backlink: true } },
				{ schema, access: accessTo('articles', ['*']) },
			);

			expect(result).toEqual(['id', 'title', 'date']);
		});

		describe('* permissions merged in behind another policy', () => {
			test('are treated as full access', () => {
				const result = convertWildcards(
					{ collection: 'articles', query: { fields: ['*.*'], alias: {}, backlink: true } },
					{ schema, access: accessTo('articles', ['id', '*']) },
				);

				expect(result).toEqual(['id', 'title', 'date']);
			});

			test('expand * to every field and only the valid aliases', () => {
				const result = convertWildcards(
					{
						collection: 'articles',
						query: { fields: ['*'], alias: { secret: 'title', bad: 'invalid' }, backlink: true },
					},
					{ schema: schemaRelational, access: accessTo('articles', ['id', '*']) },
				);

				expect(result).toEqual(['id', 'title', 'date', 'author', 'tags', 'secret']);
			});

			test('expand *.* without repeating the relational fields unexpanded', () => {
				const result = convertWildcards(
					{ collection: 'articles', query: { fields: ['*.*'], alias: {}, backlink: true } },
					{ schema: schemaRelational, access: accessTo('articles', ['id', '*']) },
				);

				expect(result).toEqual(['author.*', 'tags.*', 'id', 'title', 'date']);
			});

			test('expand *.* on the related side of an m2o without an alias field', () => {
				const result = convertWildcards(
					{ collection: 'users', query: { fields: ['*.*'], alias: {}, backlink: true } },
					{ schema: schemaRelational, access: accessTo('users', ['id', '*']) },
				);

				expect(result).toEqual(['id', 'name']);
			});
		});

		test('expands * to only the allowed fields', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['*'], alias: {}, backlink: true } },
				{ schema, access: accessTo('articles', ['id']) },
			);

			expect(result).toEqual(['id']);
		});

		test('expands * to every field for an admin without reading permissions', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['*'], alias: {}, backlink: true } },
				{ schema, access: null },
			);

			expect(result).toEqual(['id', 'title', 'date']);
		});

		test('expands * to every field without accountability, without reading permissions', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['*'], alias: {}, backlink: true } },
				{ schema, access: null },
			);

			expect(result).toEqual(['id', 'title', 'date']);
		});
	});

	describe('fields without a wildcard', () => {
		test('keeps an allowed field', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['title'], alias: {}, backlink: true } },
				{ schema, access: accessTo('articles', ['title']) },
			);

			expect(result).toEqual(['title']);
		});

		test('keeps a field for an admin', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['title'], alias: {}, backlink: true } },
				{ schema, access: null },
			);

			expect(result).toEqual(['title']);
		});

		test('keeps an unknown field with * permissions', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['invalid'], alias: {}, backlink: true } },
				{ schema, access: accessTo('articles', ['*']) },
			);

			expect(result).toEqual(['invalid']);
		});

		test('keeps an unknown field with restricted permissions', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['invalid'], alias: {}, backlink: true } },
				{ schema, access: accessTo('articles', ['id', 'title']) },
			);

			expect(result).toEqual(['invalid']);
		});

		test.each([
			['a permission without fields', accessTo('articles', [])],
			['no permission', { read: new Map() }],
		])('keeps a field with %s, for validateAst to reject', (_, access) => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['title'], alias: {}, backlink: true } },
				{ schema, access },
			);

			expect(result).toEqual(['title']);
		});

		test('leaves nested wildcards for the related collection to expand', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['author.*', 'tags.*.*'], alias: {}, backlink: true } },
				{ schema: schemaRelational, access: accessTo('articles', ['*']) },
			);

			expect(result).toEqual(['author.*', 'tags.*.*']);
		});
	});

	describe('*', () => {
		test('keeps the explicit fields around it in place', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['date', '*', 'title'], alias: {}, backlink: true } },
				{ schema, access: accessTo('articles', ['*']) },
			);

			expect(result).toEqual(['date', 'id', 'title', 'date', 'title']);
		});

		test('does not mutate the given fields', () => {
			const fields = ['*'];

			convertWildcards(
				{ collection: 'articles', query: { fields, alias: {}, backlink: true } },
				{ schema, access: accessTo('articles', ['*']) },
			);

			expect(fields).toEqual(['*']);
		});

		describe('aliases', () => {
			test('appends an alias of an existing field', () => {
				const result = convertWildcards(
					{ collection: 'articles', query: { fields: ['*'], alias: { alias: 'id' }, backlink: true } },
					{ schema, access: accessTo('articles', ['*']) },
				);

				expect(result).toEqual(['id', 'title', 'date', 'alias']);
			});

			test('handles a null alias', () => {
				const result = convertWildcards(
					{ collection: 'articles', query: { fields: ['*'], alias: null, backlink: true } },
					{ schema, access: accessTo('articles', ['*']) },
				);

				expect(result).toEqual(['id', 'title', 'date']);
			});

			test('drops an alias of an unknown field', () => {
				const result = convertWildcards(
					{ collection: 'articles', query: { fields: ['*'], alias: { alias: 'invalid' }, backlink: true } },
					{ schema, access: accessTo('articles', ['*']) },
				);

				expect(result).toEqual(['id', 'title', 'date']);
			});

			test('keeps a function alias on an allowed field', () => {
				const result = convertWildcards(
					{ collection: 'articles', query: { fields: ['*'], alias: { year: 'year(date)' }, backlink: true } },
					{ schema, access: accessTo('articles', ['id', 'date']) },
				);

				expect(result).toEqual(['id', 'date', 'year']);
			});

			test('drops aliases on fields that are not allowed', () => {
				const result = convertWildcards(
					{
						collection: 'articles',
						query: { fields: ['*'], alias: { heading: 'title', year: 'year(date)' }, backlink: true },
					},
					{ schema, access: accessTo('articles', ['id']) },
				);

				expect(result).toEqual(['id']);
			});

			describe('json functions', () => {
				test('keeps a json alias on an allowed field', () => {
					const result = convertWildcards(
						{
							collection: 'articles',
							query: { fields: ['*'], alias: { color: 'json(metadata, color)' }, backlink: true },
						},
						{ schema: schemaJson, access: accessTo('articles', ['id', 'metadata']) },
					);

					expect(result).toEqual(['id', 'metadata', 'color']);
				});

				test('drops a json alias on a field that is not allowed', () => {
					const result = convertWildcards(
						{
							collection: 'articles',
							query: { fields: ['*'], alias: { color: 'json(metadata, color)' }, backlink: true },
						},
						{ schema: schemaJson, access: accessTo('articles', ['id']) },
					);

					expect(result).toEqual(['id']);
				});

				test('drops a malformed json alias', () => {
					const result = convertWildcards(
						{ collection: 'articles', query: { fields: ['*'], alias: { color: 'json(metadata)' }, backlink: true } },
						{ schema: schemaJson, access: accessTo('articles', ['*']) },
					);

					expect(result).toEqual(['id', 'metadata']);
				});
			});
		});
	});

	describe('*.*', () => {
		test('expands every relational field one level deep', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['*.*'], alias: {}, backlink: true } },
				{ schema: schemaRelational, access: accessTo('articles', ['*']) },
			);

			expect(result).toEqual(['author.*', 'tags.*', 'id', 'title', 'date']);
		});

		test('expands every relational field to the same depth for *.*.*', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['*.*.*'], alias: {}, backlink: true } },
				{ schema: schemaRelational, access: accessTo('articles', ['*']) },
			);

			expect(result).toEqual(['author.*.*', 'tags.*.*', 'id', 'title', 'date']);
		});

		test('expands only the allowed relational fields', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['*.*'], alias: { alias: 'title' }, backlink: true } },
				{ schema: schemaRelational, access: accessTo('articles', ['id', 'title', 'author']) },
			);

			expect(result).toEqual(['author.*', 'id', 'title', 'alias']);
		});

		describe('aliases', () => {
			test('appends an alias of a non-relational field', () => {
				const result = convertWildcards(
					{ collection: 'articles', query: { fields: ['*.*'], alias: { alias: 'title' }, backlink: true } },
					{ schema: schemaRelational, access: accessTo('articles', ['*']) },
				);

				expect(result).toEqual(['author.*', 'tags.*', 'id', 'title', 'date', 'alias']);
			});

			test('handles an undefined alias', () => {
				const result = convertWildcards(
					{ collection: 'articles', query: { fields: ['*.*'], backlink: true } },
					{ schema: schemaRelational, access: accessTo('articles', ['*']) },
				);

				expect(result).toEqual(['author.*', 'tags.*', 'id', 'title', 'date']);
			});

			test('drops an alias of an unknown field', () => {
				const result = convertWildcards(
					{ collection: 'articles', query: { fields: ['*.*'], alias: { alias: 'invalid' }, backlink: true } },
					{ schema: schemaRelational, access: accessTo('articles', ['*']) },
				);

				expect(result).toEqual(['author.*', 'tags.*', 'id', 'title', 'date']);
			});

			test('drops aliases on fields that are not allowed', () => {
				const result = convertWildcards(
					{
						collection: 'articles',
						query: {
							fields: ['*.*'],
							alias: { heading: 'title', year: 'year(date)', writer: 'author' },
							backlink: true,
						},
					},
					{ schema: schemaRelational, access: accessTo('articles', ['id', 'author']) },
				);

				expect(result).toEqual(['author.*', 'id', 'writer.*']);
			});

			test('appends a function alias as year(date)', () => {
				const result = convertWildcards(
					{ collection: 'articles', query: { fields: ['*.*'], alias: { alias: 'year(date)' }, backlink: true } },
					{ schema: schemaRelational, access: accessTo('articles', ['*']) },
				);

				expect(result).toEqual(['author.*', 'tags.*', 'id', 'title', 'date', 'alias']);
			});

			test('appends an alias named year(alias)', () => {
				const result = convertWildcards(
					{ collection: 'articles', query: { fields: ['*.*'], alias: { 'year(alias)': 'date' }, backlink: true } },
					{ schema: schemaRelational, access: accessTo('articles', ['*']) },
				);

				expect(result).toEqual(['author.*', 'tags.*', 'id', 'title', 'date', 'year(alias)']);
			});

			test('expands an alias of a relational field', () => {
				const result = convertWildcards(
					{ collection: 'articles', query: { fields: ['*.*'], alias: { writer: 'author' }, backlink: true } },
					{ schema: schemaRelational, access: accessTo('articles', ['*']) },
				);

				expect(result).toEqual(['author.*', 'tags.*', 'id', 'title', 'date', 'writer.*']);
			});

			test('expands an alias of a relational field to the same depth for *.*.*', () => {
				const result = convertWildcards(
					{ collection: 'articles', query: { fields: ['*.*.*'], alias: { writer: 'author' }, backlink: true } },
					{ schema: schemaRelational, access: accessTo('articles', ['*']) },
				);

				expect(result).toEqual(['author.*.*', 'tags.*.*', 'id', 'title', 'date', 'writer.*.*']);
			});

			describe('json functions', () => {
				test('keeps a json alias on an allowed field', () => {
					const result = convertWildcards(
						{
							collection: 'articles',
							query: { fields: ['*.*'], alias: { color: 'json(metadata, color)' }, backlink: true },
						},
						{ schema: schemaJson, access: accessTo('articles', ['id', 'metadata']) },
					);

					expect(result).toEqual(['id', 'metadata', 'color']);
				});

				test('drops a json alias on a field that is not allowed', () => {
					const result = convertWildcards(
						{
							collection: 'articles',
							query: { fields: ['*.*'], alias: { color: 'json(metadata, color)' }, backlink: true },
						},
						{ schema: schemaJson, access: accessTo('articles', ['id']) },
					);

					expect(result).toEqual(['id']);
				});

				test('drops a malformed json alias', () => {
					const result = convertWildcards(
						{ collection: 'articles', query: { fields: ['*.*'], alias: { color: 'json(metadata)' }, backlink: true } },
						{ schema: schemaJson, access: accessTo('articles', ['*']) },
					);

					expect(result).toEqual(['id', 'metadata']);
				});
			});
		});
	});

	describe('backlink', () => {
		const parentRelation = getRelation(schemaRelational.relations, 'articles', 'tags')!;

		test('expands the relation back to the parent when true', () => {
			const result = convertWildcards(
				{ collection: 'articles_tags_junction', query: { fields: ['*.*'], alias: {}, backlink: true } },
				{ schema: schemaRelational, parentRelation, access: accessTo('articles_tags_junction', ['*']) },
			);

			expect(result).toEqual(['articles_id.*', 'tags_id.*', 'id']);
		});

		test('leaves the relation back to the parent unexpanded when false', () => {
			const result = convertWildcards(
				{ collection: 'articles_tags_junction', query: { fields: ['*.*'], alias: {}, backlink: false } },
				{ schema: schemaRelational, parentRelation, access: accessTo('articles_tags_junction', ['*']) },
			);

			expect(result).toEqual(['tags_id.*', 'id', 'articles_id']);
		});

		test('behaves like true when left undefined', () => {
			const result = convertWildcards(
				{ collection: 'articles_tags_junction', query: { fields: ['*.*'], alias: {} } },
				{ schema: schemaRelational, parentRelation, access: accessTo('articles_tags_junction', ['*']) },
			);

			expect(result).toEqual(['articles_id.*', 'tags_id.*', 'id']);
		});

		test('keeps every relation when false without a parent relation', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['*.*'], alias: {}, backlink: false } },
				{ schema: schemaRelational, access: accessTo('articles', ['*']) },
			);

			expect(result).toEqual(['author.*', 'tags.*', 'id', 'title', 'date']);
		});

		test('leaves an alias of the relation back to the parent unexpanded when false', () => {
			const result = convertWildcards(
				{
					collection: 'articles_tags_junction',
					query: { fields: ['*.*'], alias: { parent: 'articles_id' }, backlink: false },
				},
				{ schema: schemaRelational, parentRelation, access: accessTo('articles_tags_junction', ['*']) },
			);

			expect(result).toEqual(['tags_id.*', 'id', 'articles_id', 'parent']);
		});
	});

	describe('inactive related collections', () => {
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

		const buildSchemaM2A = (inactive: string[] = []) => {
			const built = new SchemaBuilder()
				.collection('pages', (c) => {
					c.field('id').id();
					c.field('sections').m2a(['headings', 'texts']);
				})
				.collection('headings', (c) => {
					c.field('id').id();
					c.field('title').string();
				})
				.collection('texts', (c) => {
					c.field('id').id();
					c.field('body').text();
				})
				.build();

			for (const collection of inactive) {
				delete (built.collections as Record<string, unknown>)[collection];
			}

			return built;
		};

		test('* drops an o2m alias whose collection is gone, but keeps an m2o foreign key', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['*'], alias: {}, backlink: true } },
				{ schema: schemaInactiveRelated, access: accessTo('articles', ['*']) },
			);

			expect(result).toEqual(['id', 'title', 'author']);
		});

		test('*.* drops an o2m alias whose collection is gone, but still expands a live relation', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['*.*'], alias: {}, backlink: true } },
				{ schema: schemaInactiveRelated, access: accessTo('articles', ['*']) },
			);

			expect(result).toEqual(['author.*', 'id', 'title']);
		});

		test('*.* drops an alias of an o2m whose collection is gone', () => {
			const result = convertWildcards(
				{ collection: 'articles', query: { fields: ['*.*'], alias: { related: 'links' }, backlink: true } },
				{ schema: schemaInactiveRelated, access: accessTo('articles', ['*']) },
			);

			expect(result).toEqual(['author.*', 'id', 'title']);
		});

		test('*.* keeps an a2o field unexpanded once all of its collections are gone', () => {
			const result = convertWildcards(
				{ collection: 'pages_sections', query: { fields: ['*.*'], alias: {}, backlink: true } },
				{ schema: buildSchemaM2A(['headings', 'texts']), access: accessTo('pages_sections', ['*']) },
			);

			expect(result).toEqual(['pages_id.*', 'id', 'item', 'collection']);
		});
	});
});
