import { ForbiddenError } from '@directus/errors';
import { describe, expect, test, vi } from 'vitest';
import type { Rules } from '../../../permissions/modules/fetch-rules/fetch-rules.js';
import { rulesFrom, schema } from '../../../test-utils/build-ast.js';
import type { BuildContext } from '../build-ast.js';
import { resolveSearch } from './resolve-search.js';

vi.mock('../../../logger/index.js', () => ({
	useLogger: () => ({ error: () => {} }),
}));

const admin: BuildContext = { schema, rules: null };
const context = (rules: Rules<'read'>): BuildContext => ({ schema, rules });

describe('resolveSearch', () => {
	test('should skip concealed and unsearchable fields', () => {
		expect(resolveSearch(admin, 'users', 'a').fields.map(({ field }) => field.field)).not.toContain('password');
	});

	test('should skip fields the search can never match', () => {
		expect(resolveSearch(admin, 'articles', 'a').fields.map(({ field }) => field.field)).toEqual([
			'title',
			'status',
			'body',
			'item',
			'collection',
		]);

		expect(resolveSearch(admin, 'articles', '12').fields.map(({ field }) => field.field)).toEqual([
			'id',
			'title',
			'status',
			'rating',
			'body',
			'author',
			'item',
			'collection',
		]);
	});

	test('should limit fields to allowed ones under item rules', () => {
		const ctx = context(
			rulesFrom([
				{ collection: 'articles', fields: ['title'], permissions: { status: { _eq: 'x' } } },
				{ collection: 'articles', fields: ['id'], permissions: {} },
			]),
		);

		expect(resolveSearch(ctx, 'articles', 'a').fields).toEqual([
			{ field: expect.objectContaining({ field: 'title' }), guardedBy: [0] },
		]);
	});

	test('should not guard a field every rule grants', () => {
		const ctx = context(
			rulesFrom([{ collection: 'articles', fields: ['*'], permissions: { status: { _eq: 'published' } } }]),
		);

		expect(resolveSearch(ctx, 'articles', 'a').fields.every(({ guardedBy }) => guardedBy.length === 0)).toBe(true);
	});

	test('should deny a stale rule a searched field uses', () => {
		const ctx = context(
			rulesFrom([
				{ collection: 'articles', fields: ['title'], permissions: { owner: { _eq: 1 } } },
				{ collection: 'articles', fields: ['id'], permissions: {} },
			]),
		);

		expect(() => resolveSearch(ctx, 'articles', 'a')).toThrow(new ForbiddenError());
	});

	test('should not deny a stale rule only a field the search can never match uses', () => {
		const ctx = context(
			rulesFrom([
				{ collection: 'articles', fields: ['rating'], permissions: { owner: { _eq: 1 } } },
				{ collection: 'articles', fields: ['title'], permissions: { status: { _eq: 'x' } } },
			]),
		);

		expect(resolveSearch(ctx, 'articles', 'a').fields).toEqual([
			{ field: expect.objectContaining({ field: 'title' }), guardedBy: [1] },
		]);
	});

	test('should not deny a stale rule next to a {} rule for the same field', () => {
		const ctx = context(
			rulesFrom([
				{ collection: 'articles', fields: ['title'], permissions: { owner: { _eq: 1 } } },
				{ collection: 'articles', fields: ['title'], permissions: {} },
			]),
		);

		expect(resolveSearch(ctx, 'articles', 'a').fields).toEqual([
			{ field: expect.objectContaining({ field: 'title' }), guardedBy: [] },
		]);
	});

	test('should guard the fields a * rule with an item filter grants', () => {
		const ctx = context(
			rulesFrom([
				{ collection: 'articles', fields: ['id', 'status'], permissions: {} },
				{ collection: 'articles', fields: ['*'], permissions: { status: { _eq: 'published' } } },
			]),
		);

		expect(resolveSearch(ctx, 'articles', 'a').fields.map(({ field, guardedBy }) => [field.field, guardedBy])).toEqual([
			['title', [1]],
			['status', []],
			['body', [1]],
			['item', [1]],
			['collection', [1]],
		]);
	});
});
