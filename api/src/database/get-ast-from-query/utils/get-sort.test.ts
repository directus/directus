import { ForbiddenError } from '@directus/errors';
import { SchemaBuilder } from '@directus/schema-builder';
import type { SchemaOverview } from '@directus/types';
import { describe, expect, test } from 'vitest';
import type { Access } from '../../../services/items.js';
import { getSort } from './get-sort.js';

/** Access with a single read rule on the collection, allowing the given fields */
function accessTo(collection: string, fields: string[]): Access {
	return new Map([[collection, { read: [{ filter: {}, fields: new Set(fields) }] }]]);
}

const schemaWithPrimary = new SchemaBuilder()
	.collection('collection', (c) => {
		c.field('primary').id();
	})
	.build();

const schemaWithTitle = new SchemaBuilder()
	.collection('collection', (c) => {
		c.field('primary').id();
		c.field('title').string();
	})
	.build();

const schemaWithTitleAndDate = new SchemaBuilder()
	.collection('collection', (c) => {
		c.field('primary').id();
		c.field('title').string();
		c.field('date').dateTime();
	})
	.build();

const schemaWithSort = new SchemaBuilder()
	.collection('collection', (c) => {
		c.field('primary').id();
		c.field('sort').string().sort();
	})
	.build();

const schemaWithRelationSort = new SchemaBuilder()
	.collection('collection', (c) => {
		c.field('primary').id();
		c.field('collection-sort').string().sort();

		c.field('relation-field').m2o('related-collection', undefined, (relation) => {
			relation.options({
				meta: {
					sort_field: 'relation-sort',
				},
			});
		});
	})
	.build();

const relationWithSort = schemaWithRelationSort.relations[0]!;

const schemaWithAlias = new SchemaBuilder()
	.collection('collection', (c) => {
		c.field('primary').id();
		c.field('children').o2m('child', 'parent');
		c.field('title').string();
	})
	.build();

const versionedSchemaWithTitle = {
	...schemaWithTitle,
	versioning: { collection: { shadow: { collection: 'directus_shadow_collection' } } },
} as unknown as SchemaOverview;

describe('getSort', () => {
	describe('requested sort', () => {
		test('should return the requested sort over the group', () => {
			const result = getSort(
				{ collection: 'collection', query: { sort: ['-primary'], group: ['primary'] } },
				{ schema: schemaWithPrimary, access: null },
			);

			expect(result).toEqual(['-primary']);
		});

		test('should not need a collection', () => {
			const result = getSort({ query: { sort: ['-primary'] } }, { schema: schemaWithPrimary, access: null });

			expect(result).toEqual(['-primary']);
		});

		test('should return the requested sort even when it is not readable', () => {
			const result = getSort(
				{ collection: 'collection', query: { sort: ['-primary'] } },
				{ schema: schemaWithTitle, access: accessTo('collection', ['title']) },
			);

			expect(result).toEqual(['-primary']);
		});
	});

	describe('group', () => {
		test('should return the first group field', () => {
			const result = getSort(
				{ collection: 'collection', query: { group: ['group-a', 'group-b'] } },
				{ schema: schemaWithSort, access: null },
			);

			expect(result).toEqual(['group-a']);
		});

		test('should ignore an empty group', () => {
			const result = getSort(
				{ collection: 'collection', query: { group: [] } },
				{ schema: schemaWithPrimary, access: null },
			);

			expect(result).toEqual(['primary']);
		});

		test('should return the first group field instead of falling back to a readable field', () => {
			const result = getSort(
				{ collection: 'collection', query: { group: ['date'] } },
				{ schema: schemaWithTitleAndDate, access: accessTo('collection', ['title', 'date']) },
			);

			expect(result).toEqual(['date']);
		});
	});

	describe('default sort', () => {
		test('should throw if the collection is missing', () => {
			expect(() => getSort({}, { schema: schemaWithPrimary, access: null })).toThrow(ForbiddenError);
		});

		test('should throw if the collection is not in the schema', () => {
			expect(() => getSort({ collection: 'unknown' }, { schema: schemaWithPrimary, access: null })).toThrow(
				ForbiddenError,
			);
		});

		test('should return the primary key if no other field takes precedence', () => {
			const result = getSort({ collection: 'collection' }, { schema: schemaWithPrimary, access: null });

			expect(result).toEqual(['primary']);
		});

		test("should return the collection sort field if it's defined", () => {
			const result = getSort({ collection: 'collection' }, { schema: schemaWithSort, access: null });

			expect(result).toEqual(['sort']);
		});

		test("should return the relation sort field if it's defined", () => {
			const result = getSort(
				{ collection: 'collection', relation: relationWithSort },
				{ schema: schemaWithRelationSort, access: null },
			);

			expect(result).toEqual(['relation-sort']);
		});
	});

	describe('default sort with read access', () => {
		test('should return the default sort field when it is readable', () => {
			const result = getSort(
				{ collection: 'collection' },
				{ schema: schemaWithSort, access: accessTo('collection', ['primary', 'sort']) },
			);

			expect(result).toEqual(['sort']);
		});

		test('should treat a wildcard rule as granting the default sort field', () => {
			const result = getSort(
				{ collection: 'collection' },
				{ schema: schemaWithTitle, access: accessTo('collection', ['*']) },
			);

			expect(result).toEqual(['primary']);
		});

		test('should combine the fields granted by every rule of the collection', () => {
			const access: Access = new Map([
				[
					'collection',
					{
						read: [
							{ filter: {}, fields: new Set(['title']) },
							{ filter: {}, fields: new Set(['primary']) },
						],
					},
				],
			]);

			const result = getSort({ collection: 'collection' }, { schema: schemaWithTitle, access });

			expect(result).toEqual(['primary']);
		});

		test('should fall back to the first readable field when the default sort field is not readable', () => {
			const result = getSort(
				{ collection: 'collection' },
				{ schema: schemaWithTitle, access: accessTo('collection', ['title']) },
			);

			expect(result).toEqual(['title']);
		});

		test('should skip alias fields when falling back to a readable field', () => {
			const result = getSort(
				{ collection: 'collection' },
				{ schema: schemaWithAlias, access: accessTo('collection', ['children', 'title']) },
			);

			expect(result).toEqual(['title']);
		});

		test('should return no sort when no field is readable', () => {
			const result = getSort(
				{ collection: 'collection' },
				{ schema: schemaWithTitle, access: accessTo('collection', []) },
			);

			expect(result).toBeNull();
		});
	});

	describe('versioned reads', () => {
		test('should count the fields readable through the shadow table only when versioned', () => {
			const access = accessTo('directus_shadow_collection', ['primary']);

			expect(
				getSort({ collection: 'collection', versioned: true }, { schema: versionedSchemaWithTitle, access }),
			).toEqual(['primary']);

			expect(getSort({ collection: 'collection' }, { schema: versionedSchemaWithTitle, access })).toBeNull();
		});

		test('should count the fields readable through the live table', () => {
			const result = getSort(
				{ collection: 'collection', versioned: true },
				{ schema: versionedSchemaWithTitle, access: accessTo('collection', ['primary']) },
			);

			expect(result).toEqual(['primary']);
		});
	});
});
