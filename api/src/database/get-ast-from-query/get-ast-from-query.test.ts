import { SchemaBuilder } from '@directus/schema-builder';
import { describe, expect, test } from 'vitest';
import { getAstFromQuery } from './get-ast-from-query.js';

const schema = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
	})
	.build();

describe('getAstFromQuery', () => {
	test('should use the default sort when none is requested', () => {
		const ast = getAstFromQuery({ collection: 'articles', query: { fields: ['id'] } }, { schema, access: null });

		expect(ast.query.sort).toEqual(['id']);
	});

	test('should sort grouped queries by their first group field', () => {
		const ast = getAstFromQuery(
			{ collection: 'articles', query: { group: ['title', 'id'] } },
			{ schema, access: null },
		);

		expect(ast.query.sort).toEqual(['title']);
	});

	test('should keep a requested sort', () => {
		const ast = getAstFromQuery(
			{ collection: 'articles', query: { fields: ['id'], sort: ['-title'] } },
			{ schema, access: null },
		);

		expect(ast.query.sort).toEqual(['-title']);
	});
});
