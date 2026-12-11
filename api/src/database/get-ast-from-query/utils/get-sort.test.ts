import { SchemaBuilder } from '@directus/schema-builder';
import { expect, test } from 'vitest';
import { getSort } from './get-sort.js';

test('Returns the primary key if no other field takes precedence', () => {
	const schema = new SchemaBuilder()
		.collection('collection', (c) => {
			c.field('primary').id();
		})
		.build();

	const result = getSort({ collection: 'collection' }, { schema });

	expect(result).toEqual({ sort: ['primary'], defaultSort: true });
});

test("Returns the collection sort field if it's defined", () => {
	const schema = new SchemaBuilder()
		.collection('collection', (c) => {
			c.field('primary').id();
			c.field('sort').string().sort();
		})
		.build();

	const result = getSort({ collection: 'collection' }, { schema });

	expect(result).toEqual({ sort: ['sort'], defaultSort: true });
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

	const result = getSort({ collection: 'collection', relation: schema.relations[0]! }, { schema });

	expect(result).toEqual({ sort: ['relation-sort'], defaultSort: true });
});

test('Returns the first group field without marking it as default', () => {
	const schema = new SchemaBuilder()
		.collection('collection', (c) => {
			c.field('primary').id();
			c.field('sort').string().sort();
		})
		.build();

	const result = getSort({ collection: 'collection', group: ['group-a', 'group-b'] }, { schema });

	expect(result).toEqual({ sort: ['group-a'], defaultSort: false });
});

test('Ignores an empty group', () => {
	const schema = new SchemaBuilder()
		.collection('collection', (c) => {
			c.field('primary').id();
		})
		.build();

	const result = getSort({ collection: 'collection', group: [] }, { schema });

	expect(result).toEqual({ sort: ['primary'], defaultSort: true });
});

test('Returns the requested sort without marking it as default', () => {
	const schema = new SchemaBuilder()
		.collection('collection', (c) => {
			c.field('primary').id();
		})
		.build();

	const result = getSort({ collection: 'collection', sort: ['-primary'], group: ['primary'] }, { schema });

	expect(result).toEqual({ sort: ['-primary'], defaultSort: false });
});
