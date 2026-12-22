import { SchemaBuilder } from '@directus/schema-builder';
import { getRelation } from '@directus/utils';
import { describe, expect, test } from 'vitest';
import type { Rules } from '../../../permissions/modules/fetch-rules/fetch-rules.js';
import { rulesFrom } from '../../../test-utils/build-ast.js';
import { expandWildcards } from './expand-wildcards.js';

const schema = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('published_on').date();
		c.field('data').json();
		c.field('author').m2o('users');
		c.field('comments').o2m('comments', 'article');
		c.field('tags').m2m('tags');
		c.field('item').a2o(['pages', 'archive']);
	})
	.collection('users', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.collection('comments', (c) => {
		c.field('id').id();
		c.field('text').string();
	})
	.collection('tags', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.collection('pages', (c) => {
		c.field('id').id();
		c.field('title').string();
	})
	.collection('archive', (c) => {
		c.field('id').id();
		c.field('title').string();
	})
	.options({ status: 'archived' })
	.collection('categories', (c) => {
		c.field('id').id();
		c.field('name').string();
		c.field('children').o2m('categories', 'parent');
	})
	.collection('posts', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('writer').m2o('writers');
		c.field('links').o2m('links', 'post');
		c.field('item').a2o(['archive']);
	})
	.collection('writers', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.options({ status: 'archived' })
	.collection('links', (c) => {
		c.field('id').id();
		c.field('url').string();
	})
	.options({ status: 'archived' })
	.build();

const articleFields = Object.keys(schema.collections['articles']!.fields);

const articleFieldsWithoutRelation = articleFields.filter((field) => !getRelation(schema.relations, 'articles', field));

const readableAliases: [string, Record<string, string>, string][] = [
	['an allowed field', { headline: 'title' }, 'headline'],
	['a function of an allowed field', { year: 'year(published_on)' }, 'year'],
	['a json path into an allowed field', { color: 'json(data, color)' }, 'color'],
	['an allowed field under a function-like key', { 'year(headline)': 'title' }, 'year(headline)'],
];

const unreadableAliases: [string, Record<string, string>][] = [
	['a field the rules do not allow', { headline: 'title' }],
	['a field the schema lacks', { ghost: 'missing' }],
	['a json path into a field the rules do not allow', { color: 'json(data, color)' }],
	['an invalid json path into an allowed field', { color: 'json(id)' }],
];

const tagsParent = { relation: getRelation(schema.relations, 'articles', 'tags')!, type: 'o2m' as const };

const readArticles = (fields: string[]) => rulesFrom([{ collection: 'articles', fields }]);

describe('expandWildcards', () => {
	describe('requested fields', () => {
		test('should return the fields as they are when none is a wildcard', () => {
			const fields = ['title', 'author.name', 'missing'];

			expect(
				expandWildcards({ collection: 'articles', query: { fields } }, { schema, rules: readArticles(['id']) }),
			).toEqual(fields);
		});

		test('should expand a wildcard in place among the other fields', () => {
			const query = { fields: ['author.name', '*', 'comments.text'] };

			expect(
				expandWildcards({ collection: 'articles', query }, { schema, rules: readArticles(['id', 'title']) }),
			).toEqual(['author.name', 'id', 'title', 'comments.text']);
		});

		test('should expand each of several wildcards in place, keeping duplicates', () => {
			const query = { fields: ['*', '*.*'] };

			expect(
				expandWildcards({ collection: 'articles', query }, { schema, rules: readArticles(['id', 'author']) }),
			).toEqual(['id', 'author', 'author.*', 'id']);
		});

		test('should leave a nested wildcard as it is', () => {
			const query = { fields: ['*', 'author.*'] };

			expect(expandWildcards({ collection: 'articles', query }, { schema, rules: readArticles(['id']) })).toEqual([
				'id',
				'author.*',
			]);
		});
	});

	describe('with no allowed fields', () => {
		test.each(['*', '*.*', 'title'])('should return nothing when asked for %s', (field) => {
			expect(
				expandWildcards({ collection: 'articles', query: { fields: [field] } }, { schema, rules: readArticles([]) }),
			).toEqual([]);
		});

		test("should return nothing when a rule's fields are null", () => {
			const rules = rulesFrom([{ collection: 'articles', fields: null }]);

			expect(expandWildcards({ collection: 'articles', query: { fields: ['*'] } }, { schema, rules })).toEqual([]);
		});

		test('should return nothing when the rules allow only fields the schema lacks', () => {
			expect(
				expandWildcards(
					{ collection: 'articles', query: { fields: ['*'] } },
					{ schema, rules: readArticles(['missing']) },
				),
			).toEqual([]);
		});
	});

	describe('*', () => {
		test.each<[string, Rules<'read'> | null]>([
			['given full access', null],
			['when a rule allows *', readArticles(['*'])],
			[
				'when one of two rules allows *',
				rulesFrom([
					{ collection: 'articles', fields: ['id'] },
					{ collection: 'articles', fields: ['*'] },
				]),
			],
		])('should expand to every field in the schema %s', (_, rules) => {
			expect(expandWildcards({ collection: 'articles', query: { fields: ['*'] } }, { schema, rules })).toEqual(
				articleFields,
			);
		});

		test('should expand to the fields any rule for the collection allows', () => {
			const rules = rulesFrom([
				{ collection: 'articles', fields: ['id'] },
				{ collection: 'articles', fields: ['id', 'title'] },
				{ collection: 'users', fields: ['name'] },
			]);

			expect(expandWildcards({ collection: 'articles', query: { fields: ['*'] } }, { schema, rules })).toEqual([
				'id',
				'title',
			]);
		});

		test('should leave out allowed fields the schema lacks', () => {
			expect(
				expandWildcards(
					{ collection: 'articles', query: { fields: ['*'] } },
					{ schema, rules: readArticles(['id', 'missing']) },
				),
			).toEqual(['id']);
		});

		test('should keep relations as plain fields', () => {
			const rules = readArticles(['id', 'author', 'comments', 'tags', 'item']);

			expect(expandWildcards({ collection: 'articles', query: { fields: ['*'] } }, { schema, rules })).toEqual([
				'id',
				'author',
				'comments',
				'tags',
				'item',
			]);
		});

		test('should keep an m2o or a2o to an inactive collection, but leave out an o2m to one', () => {
			expect(expandWildcards({ collection: 'posts', query: { fields: ['*'] } }, { schema, rules: null })).toEqual([
				'id',
				'title',
				'writer',
				'item',
				'collection',
			]);
		});

		test('should keep the backlink even when backlink is false', () => {
			const options = {
				collection: 'articles_tags_junction',
				query: { fields: ['*'], backlink: false },
				parent: tagsParent,
			};

			expect(expandWildcards(options, { schema, rules: null })).toEqual(['id', 'articles_id', 'tags_id']);
		});

		describe('aliases', () => {
			test.each<[string, Record<string, string>, string]>([
				...readableAliases,
				['an allowed relation', { writer: 'author' }, 'writer'],
			])('should end with an alias of %s', (_, alias, key) => {
				const rules = readArticles(['id', 'title', 'published_on', 'data', 'author']);

				expect(expandWildcards({ collection: 'articles', query: { fields: ['*'], alias } }, { schema, rules })).toEqual(
					['id', 'title', 'published_on', 'data', 'author', key],
				);
			});

			test.each(unreadableAliases)('should leave out an alias of %s', (_, alias) => {
				expect(
					expandWildcards(
						{ collection: 'articles', query: { fields: ['*'], alias } },
						{ schema, rules: readArticles(['id']) },
					),
				).toEqual(['id']);
			});

			test('should leave out an alias of an o2m to an inactive collection', () => {
				const query = { fields: ['*'], alias: { related: 'links' } };

				expect(expandWildcards({ collection: 'posts', query }, { schema, rules: null })).toEqual([
					'id',
					'title',
					'writer',
					'item',
					'collection',
				]);
			});

			test('should add no aliases when alias is null', () => {
				expect(
					expandWildcards(
						{ collection: 'articles', query: { fields: ['*'], alias: null } },
						{ schema, rules: readArticles(['id']) },
					),
				).toEqual(['id']);
			});
		});
	});

	describe('*.<rest>', () => {
		test.each<[string, Rules<'read'> | null]>([
			['given full access', null],
			[
				'when one of two rules allows *',
				rulesFrom([
					{ collection: 'articles', fields: ['id'] },
					{ collection: 'articles', fields: ['*'] },
				]),
			],
		])('should nest the rest into every relation, then add the other fields, %s', (_, rules) => {
			expect(expandWildcards({ collection: 'articles', query: { fields: ['*.*'] } }, { schema, rules })).toEqual([
				'author.*',
				'comments.*',
				'tags.*',
				'item.*',
				...articleFieldsWithoutRelation,
			]);
		});

		test('should nest the rest into the relations the rules allow', () => {
			const rules = readArticles(['id', 'title', 'author']);

			expect(expandWildcards({ collection: 'articles', query: { fields: ['*.*'] } }, { schema, rules })).toEqual([
				'author.*',
				'id',
				'title',
			]);
		});

		test('should nest the rest as it is, however many levels deep', () => {
			const rules = readArticles(['id', 'author', 'tags']);

			expect(expandWildcards({ collection: 'articles', query: { fields: ['*.*.*'] } }, { schema, rules })).toEqual([
				'author.*.*',
				'tags.*.*',
				'id',
			]);
		});

		test('should nest the rest into both sides of a relation to the same collection', () => {
			expect(
				expandWildcards({ collection: 'categories', query: { fields: ['*.*'] } }, { schema, rules: null }),
			).toEqual(['children.*', 'parent.*', 'id', 'name']);
		});

		test('should not nest into a relation to an inactive collection, keeping an m2o or a2o and leaving out an o2m', () => {
			expect(expandWildcards({ collection: 'posts', query: { fields: ['*.*'] } }, { schema, rules: null })).toEqual([
				'id',
				'title',
				'writer',
				'item',
				'collection',
			]);
		});

		describe('aliases', () => {
			test('should nest the rest into an alias of an allowed relation', () => {
				const query = { fields: ['*.*'], alias: { writer: 'author' } };

				expect(
					expandWildcards({ collection: 'articles', query }, { schema, rules: readArticles(['id', 'author']) }),
				).toEqual(['author.*', 'id', 'writer.*']);
			});

			test.each(readableAliases)('should end with an alias of %s, as it is', (_, alias, key) => {
				const rules = readArticles(['id', 'title', 'published_on', 'data']);

				expect(
					expandWildcards({ collection: 'articles', query: { fields: ['*.*'], alias } }, { schema, rules }),
				).toEqual(['id', 'title', 'published_on', 'data', key]);
			});

			test('should not nest into an alias of the backlink when backlink is false', () => {
				const options = {
					collection: 'articles_tags_junction',
					query: { fields: ['*.*'], alias: { origin: 'articles_id' }, backlink: false },
					parent: tagsParent,
				};

				expect(expandWildcards(options, { schema, rules: null })).toEqual(['tags_id.*', 'id', 'articles_id', 'origin']);
			});

			test.each(unreadableAliases)('should leave out an alias of %s', (_, alias) => {
				expect(
					expandWildcards(
						{ collection: 'articles', query: { fields: ['*.*'], alias } },
						{ schema, rules: readArticles(['id']) },
					),
				).toEqual(['id']);
			});
		});

		describe('backlinks', () => {
			const commentsParent = { relation: getRelation(schema.relations, 'comments', 'article')!, type: 'm2o' as const };
			const authorRules = readArticles(['id', 'author', 'comments']);

			test.each<[string, { backlink?: boolean }]>([
				['true', { backlink: true }],
				['unset', {}],
			])('should nest into the backlink when backlink is %s', (_, flags) => {
				const options = {
					collection: 'articles_tags_junction',
					query: { fields: ['*.*'], ...flags },
					parent: tagsParent,
				};

				expect(expandWildcards(options, { schema, rules: null })).toEqual(['articles_id.*', 'tags_id.*', 'id']);
			});

			test('should keep the backlink from an o2m as its foreign key when backlink is false', () => {
				const options = {
					collection: 'articles_tags_junction',
					query: { fields: ['*.*'], backlink: false },
					parent: tagsParent,
				};

				expect(expandWildcards(options, { schema, rules: null })).toEqual(['tags_id.*', 'id', 'articles_id']);
			});

			test('should keep the backlink from an m2o as a plain field when backlink is false', () => {
				const options = { collection: 'articles', query: { fields: ['*.*'], backlink: false }, parent: commentsParent };

				expect(expandWildcards(options, { schema, rules: authorRules })).toEqual(['author.*', 'id', 'comments']);
			});

			test('should nest into neither side of a relation to the same collection when backlink is false', () => {
				const options = {
					collection: 'categories',
					query: { fields: ['*.*'], backlink: false },
					parent: { relation: getRelation(schema.relations, 'categories', 'children')!, type: 'o2m' as const },
				};

				expect(expandWildcards(options, { schema, rules: null })).toEqual(['id', 'name', 'children', 'parent']);
			});

			test('should nest into every relation at the root when backlink is false', () => {
				const options = { collection: 'articles', query: { fields: ['*.*'], backlink: false } };

				expect(expandWildcards(options, { schema, rules: authorRules })).toEqual(['author.*', 'comments.*', 'id']);
			});
		});
	});
});
