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
	test('should mark the sort as default when none is requested', () => {
		const ast = getAstFromQuery({ collection: 'articles', query: { fields: ['id'] } }, { schema });

		expect(ast.query.sort).toEqual(['id']);
		expect(ast.defaultSort).toBe(true);
	});

	test('should sort grouped queries by their first group field without marking it as default', () => {
		const ast = getAstFromQuery({ collection: 'articles', query: { group: ['title', 'id'] } }, { schema });

		expect(ast.query.sort).toEqual(['title']);
		expect(ast.defaultSort).toBe(false);
	});

	test('should keep a requested sort', () => {
		const ast = getAstFromQuery({ collection: 'articles', query: { fields: ['id'], sort: ['-title'] } }, { schema });

		expect(ast.query.sort).toEqual(['-title']);
		expect(ast.defaultSort).toBe(false);
	});
});
