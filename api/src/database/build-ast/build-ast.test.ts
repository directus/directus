import { SchemaBuilder } from '@directus/schema-builder';
import { describe, expect, test } from 'vitest';
import { buildAst } from './build-ast.js';

const schema = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
	})
	.build();

describe('buildAst', () => {
	test('should use the default sort when none is requested', () => {
		const ast = buildAst({ collection: 'articles', query: { fields: ['id'] } }, { schema, access: null });

		expect(ast.query.sort).toEqual(['id']);
	});

	test('should sort grouped queries by their first group field', () => {
		const ast = buildAst({ collection: 'articles', query: { group: ['title', 'id'] } }, { schema, access: null });

		expect(ast.query.sort).toEqual(['title']);
	});

	test('should keep a requested sort', () => {
		const ast = buildAst(
			{ collection: 'articles', query: { fields: ['id'], sort: ['-title'] } },
			{ schema, access: null },
		);

		expect(ast.query.sort).toEqual(['-title']);
	});
});
