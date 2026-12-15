import type { Accountability, Permission } from '@directus/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Context } from '../types.js';
import { fetchDynamicVariableData } from '../utils/fetch-dynamic-variable-data.js';
import { fetchRawPermissions } from '../utils/fetch-raw-permissions.js';
import { fetchPolicies } from './fetch-policies.js';
import { fetchRules } from './fetch-rules.js';

vi.mock('./fetch-policies.js');
vi.mock('../utils/fetch-raw-permissions.js');
vi.mock('../utils/fetch-dynamic-variable-data.js');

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
	vi.mocked(fetchRawPermissions).mockResolvedValue([]);
	vi.mocked(fetchDynamicVariableData).mockResolvedValue({});
});

describe('fetchRules', () => {
	test('returns null for the system and admins', async () => {
		await expect(fetchRules({ accountability: null }, context)).resolves.toBeNull();
		await expect(fetchRules({ accountability: { ...accountability, admin: true } }, context)).resolves.toBeNull();

		expect(fetchPolicies).not.toHaveBeenCalled();
	});

	test('groups the read rules by collection, leaving their dynamic variables', async () => {
		vi.mocked(fetchRawPermissions).mockResolvedValue([
			permission({ fields: ['id', 'title'], permissions: { user_created: { _eq: '$CURRENT_USER' } } }),
			permission({ fields: ['id'] }),
			permission({ collection: 'authors', fields: null }),
		]);

		const access = await fetchRules({ accountability }, context);

		expect(access).toEqual({
			read: new Map([
				[
					'articles',
					[
						{
							...permission({ permissions: { user_created: { _eq: '$CURRENT_USER' } } }),
							fields: new Set(['id', 'title']),
						},
						{ ...permission(), fields: new Set(['id']) },
					],
				],
				['authors', [{ ...permission({ collection: 'authors' }), fields: new Set() }]],
			]),
		});

		expect(fetchDynamicVariableData).not.toHaveBeenCalled();
	});

	// The accountability adds the minimal app permissions
	test('fetches the raw permissions of the policies for the accountability', async () => {
		await fetchRules({ accountability }, context);

		expect(fetchRawPermissions).toHaveBeenCalledOnce();
		expect(fetchRawPermissions).toHaveBeenCalledWith({ action: 'read', policies: ['policy'], accountability }, context);
	});

	test('fetches the rules of the given action besides read', async () => {
		vi.mocked(fetchRawPermissions).mockImplementation(async ({ action }) => [permission({ action: action! })]);

		const access = await fetchRules({ accountability, action: 'update' }, context);

		expect(fetchRawPermissions).toHaveBeenCalledTimes(2);

		for (const action of ['read', 'update']) {
			expect(fetchRawPermissions).toHaveBeenCalledWith({ action, policies: ['policy'], accountability }, context);
		}

		expect(access?.read.get('articles')).toEqual([{ ...permission(), fields: new Set(['*']) }]);
		expect(access?.update.get('articles')).toEqual([{ ...permission({ action: 'update' }), fields: new Set(['*']) }]);
	});

	test('fetches only the rules of the given collection', async () => {
		await fetchRules({ accountability, action: 'update', collections: ['articles'] }, context);

		for (const action of ['read', 'update']) {
			expect(fetchRawPermissions).toHaveBeenCalledWith(
				{ action, policies: ['policy'], accountability, collections: ['articles'] },
				context,
			);
		}
	});
});

describe('fetchRules with resolveDynamicVariables', () => {
	test('replaces the dynamic variables of every action, fetching their data once', async () => {
		vi.mocked(fetchRawPermissions).mockImplementation(async ({ action }) =>
			action === 'read'
				? [permission({ permissions: { author: { _eq: '$CURRENT_USER.name' } }, presets: { owner: '$CURRENT_USER' } })]
				: [permission({ action: 'update', validation: { email: { _eq: '$CURRENT_USER.email' } } })],
		);

		vi.mocked(fetchDynamicVariableData).mockResolvedValue({
			$CURRENT_USER: { name: 'Jane', email: 'jane@example.com' },
		});

		const access = await fetchRules({ accountability, action: 'update', resolveDynamicVariables: true }, context);

		expect(fetchPolicies).toHaveBeenCalledOnce();
		expect(fetchDynamicVariableData).toHaveBeenCalledOnce();

		expect(fetchDynamicVariableData).toHaveBeenCalledWith(
			expect.objectContaining({
				policies: ['policy'],
				dynamicVariableContext: expect.objectContaining({ $CURRENT_USER: new Set(['name', 'email']) }),
			}),
			context,
		);

		expect(access?.read.get('articles')).toEqual([
			expect.objectContaining({ permissions: { author: { _eq: 'Jane' } }, presets: { owner: 'user' } }),
		]);

		expect(access?.update.get('articles')).toEqual([
			expect.objectContaining({ validation: { email: { _eq: 'jane@example.com' } } }),
		]);
	});
});
