import { ForbiddenError } from '@directus/errors';
import { SchemaBuilder } from '@directus/schema-builder';
import { describe, expect, test } from 'vitest';
import { getCollectionFromSchema } from './get-collection-from-schema.js';

const schema = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
	})
	.build();

describe('getCollectionFromSchema', () => {
	test('should return the collection', () => {
		expect(getCollectionFromSchema(schema, 'articles')).toBe(schema.collections['articles']);
	});

	test.each([
		['missing', undefined],
		['null', null],
	])('should throw if the collection is %s', (_, collection) => {
		expect(() => getCollectionFromSchema(schema, collection)).toThrow(ForbiddenError);
	});

	test('should throw if the collection is not in the schema', () => {
		expect(() => getCollectionFromSchema(schema, 'unknown')).toThrow(
			`You don't have permission to access collection "unknown" or it does not exist. Queried in root.`,
		);
	});

	test('should name the queried field in the error', () => {
		expect(() => getCollectionFromSchema(schema, 'unknown', { field: 'author' })).toThrow('Queried in "author".');
	});
});
