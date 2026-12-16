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

const readArticles = { action: 'read', collection: 'articles' } as Permission;
const readArticlesId = { action: 'read', collection: 'articles', fields: ['id'] } as Permission;
const readUsers = { action: 'read', collection: 'users' } as Permission;
const updateArticles = { action: 'update', collection: 'articles' } as Permission;

beforeEach(() => {
	vi.mocked(fetchPolicies).mockResolvedValue([]);
});

describe('fetchRules', () => {
	test.each([null, { admin: true } as Accountability])('should return null for full access', async (accountability) => {
		expect(await fetchRules({ accountability, action: 'read' }, context)).toBeNull();
	});

	test('should key read rules by collection, keeping their order', async () => {
		vi.mocked(fetchPermissions).mockResolvedValue([readArticles, readUsers, readArticlesId]);

		expect(await fetchRules({ accountability, action: 'read' }, context)).toEqual({
			read: new Map([
				['articles', [readArticles, readArticlesId]],
				['users', [readUsers]],
			]),
		});
	});

	test('should return read next to a non-read action', async () => {
		vi.mocked(fetchPermissions).mockImplementation(async ({ action }) =>
			action === 'read' ? [readArticles] : [updateArticles],
		);

		const rules = (await fetchRules({ accountability, action: 'update' }, context))!;

		expect(rules).toEqual({
			read: new Map([['articles', [readArticles]]]),
			update: new Map([['articles', [updateArticles]]]),
		});

		// @ts-expect-error delete wasn't requested
		expect(rules.delete).toBeUndefined();
	});

	test('should scope to the given collections', async () => {
		vi.mocked(fetchPermissions).mockImplementation(async ({ collections }) =>
			collections ? [readUsers] : [readArticles, readUsers],
		);

		expect(await fetchRules({ accountability, action: 'read', collections: ['users'] }, context)).toEqual({
			read: new Map([['users', [readUsers]]]),
		});
	});

	test('should leave dynamic variables as written on request', async () => {
		const asWritten = { ...readArticles, permissions: { author: { _eq: '$CURRENT_USER' } } };
		vi.mocked(fetchRawPermissions).mockResolvedValue([asWritten]);

		expect(await fetchRules({ accountability, action: 'read', resolveDynamicVariables: false }, context)).toEqual({
			read: new Map([['articles', [asWritten]]]),
		});
	});
});
