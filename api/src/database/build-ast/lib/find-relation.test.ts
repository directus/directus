import { getRelation } from '@directus/utils';
import { describe, expect, test } from 'vitest';
import { schema } from '../../../test-utils/build-ast.js';
import { findRelation } from './find-relation.js';

describe('findRelation', () => {
	test('should find what getRelation finds for every field', () => {
		for (const [collection, { fields }] of Object.entries(schema.collections)) {
			for (const field of Object.keys(fields)) {
				expect(findRelation(schema, collection, field)).toBe(getRelation(schema.relations, collection, field));
			}
		}
	});

	test('should keep the first match in array order', () => {
		const duplicate = { ...schema.relations[0]!, meta: null };
		const withDuplicate = { ...schema, relations: [...schema.relations, duplicate] };

		expect(findRelation(withDuplicate, duplicate.collection, duplicate.field)).toBe(schema.relations[0]);
	});

	test('should see relations assigned after an earlier lookup on the same schema object', () => {
		const later = { collections: schema.collections, relations: [] } as typeof schema;

		expect(findRelation(later, 'articles', 'author')).toBeUndefined();

		later.relations = schema.relations;

		expect(findRelation(later, 'articles', 'author')).toBe(getRelation(schema.relations, 'articles', 'author'));
	});
});
