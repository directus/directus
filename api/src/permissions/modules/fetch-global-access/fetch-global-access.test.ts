import type { Knex } from 'knex';
import { beforeEach, expect, test, vi } from 'vitest';

const mockGet = vi.fn();
const mockSet = vi.fn();

vi.mock('../../cache.js', () => ({
	useCache: () => ({
		get: mockGet,
		set: mockSet,
	}),
}));

const fetchGlobalAccessForRoles = vi.fn();
const fetchGlobalAccessForUser = vi.fn();

vi.mock('@directus/utils/node', () => ({
	fetchGlobalAccessForRoles: (...args: unknown[]) => fetchGlobalAccessForRoles(...args),
	fetchGlobalAccessForUser: (...args: unknown[]) => fetchGlobalAccessForUser(...args),
}));

const { fetchGlobalAccess } = await import('./fetch-global-access.js');

const knex = {} as Knex;

beforeEach(() => {
	vi.clearAllMocks();
	mockGet.mockResolvedValue(undefined);
	fetchGlobalAccessForRoles.mockResolvedValue({ app: false, admin: false });
	fetchGlobalAccessForUser.mockResolvedValue({ app: false, admin: false });
});

test('caches the role and user lookups, but not their combination', async () => {
	await fetchGlobalAccess({ user: 'user-a', roles: ['role-a'], ip: '10.0.0.1' }, { knex });

	const keys = mockSet.mock.calls.map(([key]) => key as string);

	expect(keys).toHaveLength(2);
	expect(keys.every((key) => /^global-access-(roles|user)-/.test(key))).toBe(true);
});

test('does not add user access to the cached role entry', async () => {
	const roleAccess = { app: false, admin: false };
	fetchGlobalAccessForRoles.mockResolvedValue(roleAccess);
	fetchGlobalAccessForUser.mockResolvedValue({ app: true, admin: true });

	const access = await fetchGlobalAccess({ user: 'user-a', roles: ['role-a'], ip: null }, { knex });

	expect(access).toEqual({ app: true, admin: true });
	expect(roleAccess).toEqual({ app: false, admin: false });
});

test('passes the accountability IP through to the per-role and per-user lookups', async () => {
	await fetchGlobalAccess({ user: 'user-a', roles: ['role-a'], ip: '10.0.0.1' }, { knex });

	expect(fetchGlobalAccessForRoles).toHaveBeenCalledWith(['role-a'], { knex, ip: '10.0.0.1' });
	expect(fetchGlobalAccessForUser).toHaveBeenCalledWith('user-a', { knex, ip: '10.0.0.1' });
});
