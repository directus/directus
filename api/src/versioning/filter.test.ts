import { SchemaBuilder } from '@directus/schema-builder';
import type { Filter, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { describe, expect, test } from 'vitest';
import { toRule } from '../__utils__/access.js';
import type { SchemaHelper } from '../database/helpers/schema/types.js';
import { VersioningHelper } from '../database/helpers/versioning/types.js';
import {
	type FilterContext,
	type FilterOptions,
	isFieldCondition,
	nestFilter,
	nestOrExists,
	rewriteFilter,
} from './filter.js';

// `articles` stands in for the virtual collection, which has the system columns and references to versions
const schema = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('author').m2o('authors');
		c.field('category').m2o('categories');
		c.field('tags').o2m('tags', 'article');
		c.field('version_ref_author').m2o('directus_shadow_authors');
	})
	.collection('authors', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.collection('categories', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.collection('tags', (c) => {
		c.field('id').id();
		c.field('label').string();
	})
	.collection('directus_shadow_authors', (c) => {
		c.field('version_id').id();
		c.field('version_type').string();
		c.field('id').integer();
		c.field('name').string();
	})
	.build() as SchemaOverview;

const versioning = new VersioningHelper(
	{} as Knex,
	{ getMaxIdentifierLength: () => Infinity } as unknown as SchemaHelper,
);

function rewrite(filter: Filter, options: Partial<FilterOptions> = {}, context: Partial<FilterContext> = {}) {
	return {
		result: rewriteFilter(
			filter,
			{ collection: 'articles', hasSystemFields: true, references: true, ...options },
			{ schema, versioning, ...context },
		),
	};
}

describe('rewriteFilter', () => {
	test('maps version system fields to the system columns', () => {
		expect(rewrite({ title: { _eq: 'a' }, directus_version: { type: { _eq: 'draft' } } } as Filter).result).toEqual({
			title: { _eq: 'a' },
			version_type: { _eq: 'draft' },
		});
	});

	test('rewrites nested logical, _some and _none operators', () => {
		expect(
			rewrite({
				_or: [{ directus_version: { id: { _eq: 1 } } }, { _and: [{ directus_version: { name: { _null: true } } }] }],
			} as Filter).result,
		).toEqual({ _or: [{ version_id: { _eq: 1 } }, { _and: [{ version_name: { _null: true } }] }] });

		expect(rewrite({ tags: { _some: { label: { _eq: 'a' } } } } as Filter).result).toEqual({
			tags: { _some: { label: { _eq: 'a' } } },
		});
	});

	test('never matches version system fields that live items without system columns lack', () => {
		expect(
			rewrite({ directus_version: { type: { _eq: 'draft' } } } as Filter, { hasSystemFields: false }).result,
		).toEqual({
			_and: [{ id: { _in: [] } }],
		});
	});

	test('drops version system fields that live items without system columns match', () => {
		expect(
			rewrite({ title: { _eq: 'a' }, directus_version: { type: { _eq: 'published' } } } as Filter, {
				hasSystemFields: false,
			}).result,
		).toEqual({ title: { _eq: 'a' } });
	});

	test('matches every equality operator on the type of live items against published', () => {
		const matches = (condition: Record<string, unknown>) =>
			Object.keys(rewrite({ directus_version: { type: condition } } as Filter, { hasSystemFields: false }).result)
				.length === 0;

		expect(matches({ _eq: 'published' })).toBe(true);
		expect(matches({ _neq: 'published' })).toBe(false);
		expect(matches({ _in: ['draft', 'published'] })).toBe(true);
		expect(matches({ _nin: ['published'] })).toBe(false);
	});

	test('throws on other operators on the type of live items', () => {
		expect(() =>
			rewrite({ directus_version: { type: { _contains: 'pub' } } } as Filter, { hasSystemFields: false }),
		).toThrow('Operator "_contains" isn\'t supported on "directus_version.type" of live items');
	});

	test("throws on version system fields other than type of collections that aren't versioned", () => {
		expect(() =>
			rewrite({ directus_version: { name: { _eq: 'Spring' } } } as Filter, { hasSystemFields: false }),
		).toThrow('Only "directus_version.type" can be filtered on');
	});

	test('keeps operators directly on relational fields', () => {
		expect(rewrite({ author: { _null: true } }).result).toEqual({ author: { _null: true } });
	});

	test('matches m2o filters against the live related item or the referenced version', () => {
		const { result } = rewrite({ author: { name: { _eq: 'Jane' } } } as Filter);

		expect(result).toEqual({
			_and: [
				{
					_or: [
						{ author: { name: { _eq: 'Jane' } } },
						{ _and: [{ author: { _null: true } }, { version_ref_author: { name: { _eq: 'Jane' } } }] },
					],
				},
			],
		});
	});

	test('applies version system fields on related items to the live item and the referenced version', () => {
		expect(rewrite({ author: { directus_version: { type: { _eq: 'draft' } } } } as Filter).result).toEqual({
			_and: [
				{
					_or: [
						{ _and: [{ author: { id: { _in: [] } } }] },
						{ _and: [{ author: { _null: true } }, { version_ref_author: { version_type: { _eq: 'draft' } } }] },
					],
				},
			],
		});
	});

	test('nests m2o filters on related collections without versions', () => {
		expect(rewrite({ category: { name: { _eq: 'News' } } } as Filter).result).toEqual({
			category: { name: { _eq: 'News' } },
		});
	});

	test('requires the related item to exist if no conditions are left', () => {
		expect(rewrite({ category: { directus_version: { type: { _eq: 'published' } } } } as Filter).result).toEqual({
			category: { _nnull: true },
		});
	});

	test("doesn't follow references to versions if they're disabled", () => {
		const { result } = rewrite({ author: { name: { _eq: 'Jane' } } } as Filter, { references: false });

		expect(result).toEqual({ author: { name: { _eq: 'Jane' } } });
	});

	test('filters o2m relations on the live related items', () => {
		expect(rewrite({ tags: { directus_version: { type: { _eq: 'draft' } } } } as Filter).result).toEqual({
			_and: [{ _and: [{ tags: { id: { _in: [] } } }] }],
		});
	});

	describe('live related items of versioned collections', () => {
		const versionedSchema = {
			...schema,
			versioning: { authors: { shadow: schema.collections['directus_shadow_authors'] } },
		} as unknown as SchemaOverview;

		test('match the system fields of their published version, one condition per column', () => {
			const { result } = rewrite(
				{ author: { directus_version: { date_updated: { _gt: '2026-01-01' }, id: { _null: true } } } } as Filter,
				{ references: false },
				{ schema: versionedSchema },
			);

			expect(result).toEqual({
				_and: [
					{
						_and: [
							{ author: { directus_version: { version_date_updated: { _gt: '2026-01-01' } } } },
							{ author: { directus_version: { version_id: { _null: true } } } },
						],
					},
				],
			});
		});

		test('are always published', () => {
			const filter = (type: string) =>
				({ author: { directus_version: { type: { _eq: type }, name: { _eq: 'Spring' } } } }) as Filter;

			expect(rewrite(filter('published'), { references: false }, { schema: versionedSchema }).result).toEqual({
				_and: [{ _and: [{ author: { directus_version: { version_name: { _eq: 'Spring' } } } }] }],
			});

			expect(rewrite(filter('draft'), { references: false }, { schema: versionedSchema }).result).toEqual({
				_and: [{ _and: [{ author: { id: { _in: [] } } }] }],
			});
		});
	});

	test('keeps fields that are no relation', () => {
		expect(rewrite({ title: { _eq: 'a' }, unknown: { nested: true } } as Filter).result).toEqual({
			title: { _eq: 'a' },
			unknown: { nested: true },
		});
	});
});

describe('nestOrExists', () => {
	test('nests the filter under the field', () => {
		expect(nestOrExists('author', { name: { _eq: 'Jane' } } as Filter)).toEqual({ author: { name: { _eq: 'Jane' } } });
	});

	test('requires the related item to exist for empty filters', () => {
		expect(nestOrExists('author', {})).toEqual({ author: { _nnull: true } });
	});
});

describe('rewriteFilter with read rules', () => {
	const versionedSchema = {
		...schema,
		versioning: {
			articles: { union: { collection: 'articles' }, shadow: { collection: 'directus_shadow_articles' } },
			authors: { union: { collection: 'directus_union_authors' }, shadow: { collection: 'directus_shadow_authors' } },
		},
	} as unknown as SchemaOverview;

	const rule = (...fields: string[]) => toRule({ fields });

	function rewriteWithRules(filter: Filter, rules: Record<string, string[]>) {
		return rewrite(
			filter,
			{},
			{
				schema: versionedSchema,
				rules: new Map(Object.entries(rules).map(([collection, fields]) => [collection, [rule(...fields)]])),
			},
		).result;
	}

	test('keeps conditions on fields both the collection and its shadow table grant', () => {
		expect(
			rewriteWithRules({ title: { _eq: 'a' } } as Filter, {
				articles: ['title'],
				directus_shadow_articles: ['*'],
			}),
		).toEqual({ title: { _eq: 'a' } });
	});

	test('limits conditions on fields only the collection grants to the live rows', () => {
		expect(
			rewriteWithRules({ title: { _eq: 'a' } } as Filter, { articles: ['title'], directus_shadow_articles: ['id'] }),
		).toEqual({ _and: [{ _and: [{ title: { _eq: 'a' } }, { version_type: { _eq: 'published' } }] }] });
	});

	test('limits conditions on fields only the shadow table grants to the versions', () => {
		expect(rewriteWithRules({ title: { _eq: 'a' } } as Filter, { directus_shadow_articles: ['title'] })).toEqual({
			_and: [{ _and: [{ title: { _eq: 'a' } }, { version_type: { _neq: 'published' } }] }],
		});
	});

	test('limits the referenced versions of related items to the published ones when only the related collection grants the field', () => {
		const result = rewriteWithRules({ author: { name: { _eq: 'Jane' } } } as Filter, {
			articles: ['*'],
			directus_shadow_articles: ['*'],
			authors: ['name'],
		});

		expect(result).toEqual({
			_and: [
				{
					_or: [
						{ author: { name: { _eq: 'Jane' } } },
						{
							_and: [
								{ author: { _null: true } },
								{
									_and: [
										{
											_and: [
												{ version_ref_author: { name: { _eq: 'Jane' } } },
												{ version_ref_author: { version_type: { _eq: 'published' } } },
											],
										},
									],
								},
							],
						},
					],
				},
			],
		});
	});

	test('never matches the live related items when only the shadow table of the related collection grants the field', () => {
		const result = rewriteWithRules({ author: { name: { _eq: 'Jane' } } } as Filter, {
			articles: ['*'],
			directus_shadow_articles: ['*'],
			directus_shadow_authors: ['name'],
		});

		expect(result).toEqual({
			_and: [
				{
					_or: [
						{ author: { id: { _in: [] } } },
						{
							_and: [
								{ author: { _null: true } },
								{
									_and: [
										{
											_and: [
												{ version_ref_author: { name: { _eq: 'Jane' } } },
												{ version_ref_author: { version_type: { _neq: 'published' } } },
											],
										},
									],
								},
							],
						},
					],
				},
			],
		});
	});

	test('leaves conditions unchanged without rules', () => {
		expect(rewrite({ title: { _eq: 'a' } } as Filter, {}, { schema: versionedSchema, rules: null }).result).toEqual({
			title: { _eq: 'a' },
		});
	});
});

describe('nestFilter', () => {
	test('nests a single condition', () => {
		expect(nestFilter('author', { name: { _eq: 'Jane' } } as Filter)).toEqual({ author: { name: { _eq: 'Jane' } } });
	});

	test('splits multiple conditions into an _and', () => {
		expect(nestFilter('author', { name: { _eq: 'Jane' }, id: { _gt: 1 } } as Filter)).toEqual({
			_and: [{ author: { name: { _eq: 'Jane' } } }, { author: { id: { _gt: 1 } } }],
		});
	});

	test('moves logical operators above the field', () => {
		expect(nestFilter('author', { _or: [{ name: { _eq: 'a' } }, { name: { _eq: 'b' } }] } as Filter)).toEqual({
			_or: [{ author: { name: { _eq: 'a' } } }, { author: { name: { _eq: 'b' } } }],
		});
	});
});

describe('isFieldCondition', () => {
	test.each([
		[{ _null: true }, true],
		[{ _eq: 1, _neq: 2 }, true],
		[{ name: { _eq: 'a' } }, false],
		[{ _and: [] }, false],
		[{ _some: {} }, false],
	])('%o → %s', (value, expected) => {
		expect(isFieldCondition(value)).toBe(expected);
	});
});
