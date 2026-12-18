import type { Accountability, Permission } from '@directus/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fetchPermissions } from '../../lib/fetch-permissions.js';
import { fetchPolicies } from '../../lib/fetch-policies.js';
import type { Context } from '../../types.js';
import { fetchRawPermissions } from '../../utils/fetch-raw-permissions.js';
import { fetchRules } from './fetch-rules.js';

vi.mock('../../lib/fetch-policies.js');
vi.mock('../../lib/fetch-permissions.js');
vi.mock('../../utils/fetch-raw-permissions.js');

const accountability = { admin: false } as Accountability;
const context = {} as Context;

const row = (overrides: Partial<Permission>): Permission => ({
	id: 1,
	policy: 'p1',
	collection: 'articles',
	action: 'read',
	permissions: null,
	validation: null,
	presets: null,
	fields: null,
	...overrides,
});

const readArticles = row({});
const readArticlesId = row({ id: 2, fields: ['id'] });
const readUsers = row({ id: 3, collection: 'users' });
const updateArticles = row({ id: 4, action: 'update' });

const published = { status: { _eq: 'published' } };
const noFields = { allowedFields: new Set(), unconditionalFields: new Set() };

async function fetchReadRules(rows: Permission[]) {
	vi.mocked(fetchPermissions).mockResolvedValue(rows);

	return (await fetchRules({ accountability, action: 'read' }, context))!.read;
}

beforeEach(() => {
	vi.mocked(fetchPolicies).mockResolvedValue([]);
});

describe('fetchRules', () => {
	test.each([null, { admin: true } as Accountability])('should return null for full access', async (accountability) => {
		expect(await fetchRules({ accountability, action: 'read' }, context)).toBeNull();
	});

	test('should group the read rows by collection, keeping their order', async () => {
		expect(await fetchReadRules([readArticles, readUsers, readArticlesId])).toEqual(
			new Map([
				[
					'articles',
					{
						permissions: [readArticles, readArticlesId],
						allowedFields: new Set(['id']),
						unconditionalFields: new Set(['id']),
					},
				],
				['users', { permissions: [readUsers], ...noFields }],
			]),
		);
	});

	test('should return read next to a non-read action', async () => {
		vi.mocked(fetchPermissions).mockImplementation(async ({ action }) =>
			action === 'read' ? [readArticles] : [updateArticles],
		);

		const rules = (await fetchRules({ accountability, action: 'update' }, context))!;

		expect(rules).toEqual({
			read: new Map([['articles', { permissions: [readArticles], ...noFields }]]),
			update: new Map([['articles', { permissions: [updateArticles], ...noFields }]]),
		});

		// @ts-expect-error
		expect(rules.delete).toBeUndefined();
	});

	test('should scope to the given collections', async () => {
		vi.mocked(fetchPermissions).mockImplementation(async ({ collections }) =>
			collections ? [readUsers] : [readArticles, readUsers],
		);

		expect(await fetchRules({ accountability, action: 'read', collections: ['users'] }, context)).toEqual({
			read: new Map([['users', { permissions: [readUsers], ...noFields }]]),
		});
	});

	test('should leave dynamic variables as written on request', async () => {
		const asWritten = { ...readArticles, permissions: { author: { _eq: '$CURRENT_USER' } } };
		vi.mocked(fetchRawPermissions).mockResolvedValue([asWritten]);

		expect(await fetchRules({ accountability, action: 'read', resolveDynamicVariables: false }, context)).toEqual({
			read: new Map([['articles', { permissions: [asWritten], ...noFields }]]),
		});
	});

	test('should union the allowed fields in rule order', async () => {
		const rules = await fetchReadRules([
			row({ fields: ['title', 'status'], permissions: published }),
			row({ fields: ['status', 'id'] }),
		]);

		expect([...rules.get('articles')!.allowedFields!]).toEqual(['title', 'status', 'id']);
	});

	test('should allow every field once a row allows *', async () => {
		const rules = await fetchReadRules([row({ fields: ['title'] }), row({ fields: ['*'] }), row({ fields: ['id'] })]);

		expect(rules.get('articles')!.allowedFields).toBeNull();
	});

	test('should take the unconditional fields only from rows without an item rule', async () => {
		const rules = await fetchReadRules([
			row({ fields: ['title'], permissions: published }),
			row({ fields: ['id'], permissions: {} }),
			row({ fields: ['status'], permissions: null }),
		]);

		expect(rules.get('articles')).toMatchObject({
			allowedFields: new Set(['title', 'id', 'status']),
			unconditionalFields: new Set(['id', 'status']),
		});
	});

	test('should keep the unconditional fields when only a row with an item rule allows *', async () => {
		const rules = await fetchReadRules([row({ fields: ['*'], permissions: published }), row({ fields: ['id'] })]);

		expect(rules.get('articles')).toMatchObject({ allowedFields: null, unconditionalFields: new Set(['id']) });
	});

	test('should allow every field unconditionally when a row without an item rule allows *', async () => {
		const rules = await fetchReadRules([row({ fields: ['*'] })]);

		expect(rules.get('articles')).toMatchObject({ allowedFields: null, unconditionalFields: null });
	});

	test('should add nothing for a row without fields', async () => {
		const withoutFields = { ...row({}), fields: undefined } as unknown as Permission;
		const rules = await fetchReadRules([row({ fields: null }), withoutFields]);

		expect(rules.get('articles')).toMatchObject(noFields);
	});
});
