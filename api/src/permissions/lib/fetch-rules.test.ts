import type { Accountability, Permission } from '@directus/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Context } from '../types.js';
import { fetchPermissions } from './fetch-permissions.js';
import { fetchPolicies } from './fetch-policies.js';
import { fetchRules } from './fetch-rules.js';

vi.mock('./fetch-policies.js');
vi.mock('./fetch-permissions.js');

const context = {} as Context;
const accountability = { user: 'user', roles: [], admin: false } as unknown as Accountability;

function permission(overrides: Partial<Permission> = {}): Permission {
	return {
		policy: 'policy',
		collection: 'articles',
		action: 'read',
		permissions: null,
		validation: null,
		presets: null,
		fields: ['*'],
		...overrides,
	};
}

beforeEach(() => {
	vi.clearAllMocks();

	vi.mocked(fetchPolicies).mockResolvedValue(['policy']);
	vi.mocked(fetchPermissions).mockResolvedValue([]);
});

describe('fetchRules', () => {
	test('returns null for the system and admins', async () => {
		await expect(fetchRules({ accountability: null }, context)).resolves.toBeNull();
		await expect(fetchRules({ accountability: { ...accountability, admin: true } }, context)).resolves.toBeNull();

		expect(fetchPolicies).not.toHaveBeenCalled();
	});

	test('groups the read rules by collection', async () => {
		vi.mocked(fetchPermissions).mockResolvedValue([
			permission({ fields: ['id', 'title'], permissions: { status: { _eq: 'published' } } }),
			permission({ fields: ['id'] }),
			permission({ collection: 'authors', fields: null }),
		]);

		const access = await fetchRules({ accountability }, context);

		expect(access).toEqual({
			read: new Map([
				[
					'articles',
					[
						{ filter: { status: { _eq: 'published' } }, fields: new Set(['id', 'title']) },
						{ filter: {}, fields: new Set(['id']) },
					],
				],
				['authors', [{ filter: {}, fields: new Set() }]],
			]),
		});
	});

	// With the accountability and without `bypassDynamicVariableProcessing`, the dynamic variables of the filters are
	// replaced and the minimal app and share permissions apply
	test('fetches the permissions processed for the accountability', async () => {
		await fetchRules({ accountability }, context);

		expect(fetchPermissions).toHaveBeenCalledOnce();
		expect(fetchPermissions).toHaveBeenCalledWith({ action: 'read', policies: ['policy'], accountability }, context);
	});

	test('fetches the rules of the given action besides read', async () => {
		vi.mocked(fetchPermissions).mockImplementation(async ({ action }) => [permission({ action: action! })]);

		const access = await fetchRules({ accountability, action: 'update' }, context);

		expect(fetchPermissions).toHaveBeenCalledTimes(2);

		for (const action of ['read', 'update']) {
			expect(fetchPermissions).toHaveBeenCalledWith({ action, policies: ['policy'], accountability }, context);
		}

		expect(access?.read.get('articles')).toEqual([{ filter: {}, fields: new Set(['*']) }]);
		expect(access?.update?.get('articles')).toEqual([{ filter: {}, fields: new Set(['*']) }]);
	});
});
