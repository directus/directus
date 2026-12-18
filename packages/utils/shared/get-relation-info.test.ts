import { SchemaBuilder } from '@directus/schema-builder';
import type { Relation, RelationMeta } from '@directus/types';
import { describe, expect, test } from 'vitest';
import { getRelationInfo, isImplicitRelation } from './get-relation-info.js';

describe('isImplicitRelation', () => {
	test.each([
		['$FOLLOW(comments, article)', true],
		['$FOLLOW(blocks, item, collection)', true],
		['$FOLLOW(comments, article', false],
		['comments', false],
		['count($FOLLOW(comments, article))', false],
	])('%s → %s', (field, expected) => {
		expect(isImplicitRelation(field)).toBe(expected);
	});
});

describe('getRelationInfo', () => {
	test('Error on suspiciously long implicit $FOLLOW', () => {
		expect(() =>
			getRelationInfo(
				[],
				'related_test_collection',
				'$FOLLOW(test_collection, test_field, aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)',
			),
		).toThrowError(Error);
	});

	test('Generate a new relation object for an implicit o2m relation', () => {
		const result = getRelationInfo([], 'related_test_collection', '$FOLLOW(test_collection, test_field)');

		expect(result).toEqual({
			relation: {
				collection: 'test_collection',
				field: 'test_field',
				related_collection: 'related_test_collection',
				schema: null,
				meta: null,
			},
			relationType: 'o2m',
			oppositeCollection: 'test_collection',
		});
	});

	test('Generate a new relation object for an implicit o2a relation', () => {
		const result = getRelationInfo(
			[],
			'related_test_collection',
			'$FOLLOW(test_collection, test_field, test_collection_field)',
		);

		expect(result).toEqual({
			relation: {
				collection: 'test_collection',
				field: 'test_field',
				related_collection: 'related_test_collection',
				schema: null,
				meta: {
					one_collection_field: 'test_collection_field',
				},
			},
			relationType: 'o2a',
			oppositeCollection: 'test_collection',
		});
	});

	test('Generate an o2a relation object for an implicit relation on an a2o field', () => {
		const a2o: Relation = {
			collection: 'blocks',
			field: 'item',
			related_collection: null,
			schema: null,
			meta: {
				one_collection_field: 'collection',
				one_allowed_collections: ['text_blocks', 'number_blocks'],
			} as RelationMeta,
		};

		const result = getRelationInfo([a2o], 'text_blocks', '$FOLLOW(blocks, item)');

		expect(result).toEqual({
			relation: {
				collection: 'blocks',
				field: 'item',
				related_collection: 'text_blocks',
				schema: null,
				meta: { one_collection_field: 'collection' },
			},
			relationType: 'o2a',
			oppositeCollection: 'blocks',
		});
	});

	test('Returns the correct existing relation for the given collection/field', () => {
		const schema = new SchemaBuilder()
			.collection('collection', (c) => {
				c.field('id').id();
				c.field('o2m').o2m('related_o2m_collection', 'related_o2m_field');
				c.field('m2o').m2o('related_m2o_collection', 'related_m2o_field');
				c.field('a2o').a2o(['related_a2o_collection1', 'related_a2o_collection2']);
			})
			.build();

		const o2mResult = getRelationInfo(schema.relations, 'collection', 'o2m');

		expect(o2mResult).toMatchInlineSnapshot(`
			{
			  "oppositeCollection": "related_o2m_collection",
			  "relation": {
			    "collection": "related_o2m_collection",
			    "field": "related_o2m_field",
			    "meta": {
			      "id": 0,
			      "junction_field": null,
			      "many_collection": "related_o2m_collection",
			      "many_field": "related_o2m_field",
			      "one_allowed_collections": null,
			      "one_collection": "collection",
			      "one_collection_field": null,
			      "one_deselect_action": "nullify",
			      "one_field": "o2m",
			      "sort_field": null,
			    },
			    "related_collection": "collection",
			    "schema": {
			      "column": "related_o2m_field",
			      "constraint_name": "related_o2m_collection_related_o2m_field_foreign",
			      "foreign_key_column": "id",
			      "foreign_key_schema": "public",
			      "foreign_key_table": "collection",
			      "on_delete": "SET NULL",
			      "on_update": "NO ACTION",
			      "table": "related_o2m_collection",
			    },
			  },
			  "relationType": "o2m",
			}
		`);

		const m2oResult = getRelationInfo(schema.relations, 'collection', 'm2o');

		expect(m2oResult).toMatchInlineSnapshot(`
			{
			  "oppositeCollection": "related_m2o_collection",
			  "relation": {
			    "collection": "collection",
			    "field": "m2o",
			    "meta": {
			      "id": 1,
			      "junction_field": null,
			      "many_collection": "collection",
			      "many_field": "m2o",
			      "one_allowed_collections": null,
			      "one_collection": "related_m2o_collection",
			      "one_collection_field": null,
			      "one_deselect_action": "nullify",
			      "one_field": "related_m2o_field",
			      "sort_field": null,
			    },
			    "related_collection": "related_m2o_collection",
			    "schema": {
			      "column": "m2o",
			      "constraint_name": "collection_m2o_foreign",
			      "foreign_key_column": "id",
			      "foreign_key_schema": "public",
			      "foreign_key_table": "related_m2o_collection",
			      "on_delete": "SET NULL",
			      "on_update": "NO ACTION",
			      "table": "collection",
			    },
			  },
			  "relationType": "m2o",
			}
		`);

		const a2oResult = getRelationInfo(schema.relations, 'collection', 'a2o');

		expect(a2oResult).toMatchInlineSnapshot(`
			{
			  "oppositeCollection": null,
			  "relation": {
			    "collection": "collection",
			    "field": "a2o",
			    "meta": {
			      "id": 2,
			      "junction_field": null,
			      "many_collection": "collection",
			      "many_field": "a2o",
			      "one_allowed_collections": [
			        "related_a2o_collection1",
			        "related_a2o_collection2",
			      ],
			      "one_collection": null,
			      "one_collection_field": "collection",
			      "one_deselect_action": "nullify",
			      "one_field": null,
			      "sort_field": null,
			    },
			    "related_collection": null,
			    "schema": null,
			  },
			  "relationType": "a2o",
			}
		`);

		const noResult = getRelationInfo(schema.relations, 'does not exist', 'wrong field');

		expect(noResult).toEqual({
			relation: null,
			relationType: null,
			oppositeCollection: null,
		});
	});
});
