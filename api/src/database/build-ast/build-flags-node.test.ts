import { CollectionInactiveError } from '@directus/errors';
import type { Permission } from '@directus/types';
import { describe, expect, test } from 'vitest';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../permissions/utils/create-error.js';
import { rulesFrom, schema } from '../../test-utils/build-ast.js';
import { buildFlagsNode } from './build-flags-node.js';

const build = (rows: Partial<Permission>[] | null, fields: string[]) =>
	buildFlagsNode(
		{ collection: 'articles', fields, systemQuery: null, limit: 1 },
		{ schema, rules: rows && rulesFrom(rows) },
	);

describe('buildFlagsNode', () => {
	test('should take an o2m alias name as a plain column and inject the primary key', () => {
		const node = build([{ collection: 'articles' }], ['comments']);

		expect(node.columns.map(({ fieldKey, injected }) => [fieldKey, injected])).toEqual([
			['comments', false],
			['id', true],
		]);
	});

	test('should refuse an inactive collection', () => {
		expect(() =>
			buildFlagsNode(
				{ collection: 'archive', fields: ['title'], systemQuery: null, limit: 1 },
				{ schema, rules: rulesFrom([{ collection: 'archive' }]) },
			),
		).toThrow(CollectionInactiveError);
	});

	test('should name every unknown field', () => {
		expect(() => build([{ collection: 'articles' }], ['nope', 'title', 'gone'])).toThrow(
			createFieldsForbiddenError('', 'articles', ['nope', 'gone']),
		);
	});

	test('should refuse a collection without rules', () => {
		expect(() => build([{ collection: 'users' }], ['title'])).toThrow(createCollectionForbiddenError('', 'articles'));
	});

	test.each([
		{ name: 'an active collection with an unknown field', collection: 'articles', fields: ['nope'] },
		{ name: 'an inactive collection', collection: 'archive', fields: ['title'] },
		{ name: 'an inactive collection with an unknown field', collection: 'archive', fields: ['nope'] },
	])('should refuse $name without rules like any other collection without rules', ({ collection, fields }) => {
		expect(() =>
			buildFlagsNode(
				{ collection, fields, systemQuery: null, limit: 1 },
				{ schema, rules: rulesFrom([{ collection: 'users' }]) },
			),
		).toThrow(createCollectionForbiddenError('', collection));
	});

	test('should name every forbidden field', () => {
		expect(() => build([{ collection: 'articles', fields: ['id'] }], ['title', 'id', 'status'])).toThrow(
			createFieldsForbiddenError('', 'articles', ['title', 'status']),
		);
	});

	test('should check nothing for admins', () => {
		expect(build(null, ['title']).cases).toEqual([]);
	});

	test('should resolve the system query without checking field access and set when-cases', () => {
		const node = buildFlagsNode(
			{ collection: 'articles', fields: ['title'], systemQuery: { filter: { id: { _in: [1, 2] } } }, limit: 2 },
			{
				schema,
				rules: rulesFrom([
					{ collection: 'articles', permissions: { status: { _eq: 'published' } }, fields: ['title'] },
					{ collection: 'articles', permissions: {}, fields: ['author'] },
				]),
			},
		);

		expect(node.query.filter).toEqual([
			expect.objectContaining({ kind: 'conditional', operator: '_in', value: [1, 2] }),
		]);

		expect(node.query.limit).toBe(2);
		expect(node.columns[0]!.guardedBy).toEqual([0]);
	});
});
