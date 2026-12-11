import { SchemaBuilder } from '@directus/schema-builder';
import type { Query } from '@directus/types';
import { expect, test } from 'vitest';
import { getDefaultSort } from './get-default-sort.js';

test('Returns the primary key if no other field takes precedence', () => {
	const schema = new SchemaBuilder()
		.collection('collection', (c) => {
			c.field('primary').id();
		})
		.build();

	const result = getDefaultSort({ collection: 'collection' }, { schema });

	expect(result).toEqual(['primary']);
});

test("Returns the collection sort field if it's defined", () => {
	const schema = new SchemaBuilder()
		.collection('collection', (c) => {
			c.field('primary').id();
			c.field('sort').string().sort();
		})
		.build();

	const result = getDefaultSort({ collection: 'collection' }, { schema });

	expect(result).toEqual(['sort']);
});

test("Returns the relation sort field if it's defined", () => {
	const schema = new SchemaBuilder()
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

	const result = getDefaultSort({ collection: 'collection', relation: schema.relations[0]! }, { schema });

	expect(result).toEqual(['relation-sort']);
});

test('Returns the group by field if it is defined in the query', () => {
	const schema = new SchemaBuilder()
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

	const query = {
		group: ['group-by'],
	} as Query;

	const result = getDefaultSort({ collection: 'collection', relation: schema.relations[0]!, query }, { schema });

	expect(result).toEqual(['group-by']);
});
