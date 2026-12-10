import { EventEmitter } from 'node:events';
import { useEnv } from '@directus/env';
import type { Accountability, SchemaOverview } from '@directus/types';
import type { Request, Response } from 'express';
import type { Knex } from 'knex';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { getCache, getCacheValue, setCacheValue } from '../../cache.js';
import emitter from '../../emitter.js';
import { PoliciesService } from '../../services/policies.js';
import { RolesService } from '../../services/roles.js';
import { UsersService } from '../../services/users.js';
import type { Context } from '../types.js';
import type { DynamicVariableContext } from './extract-required-dynamic-variable-context.js';
import { fetchDynamicVariableData } from './fetch-dynamic-variable-data.js';
import { requestMemoMiddleware } from './request-memo.js';

const mainDatabase = vi.hoisted(() => ({ isTransaction: false }));

vi.mock('../../database/index.js', () => ({
	default: () => mainDatabase,
}));

vi.mock('@directus/env', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@directus/env')>();
	return { ...actual, useEnv: vi.fn(actual.useEnv) };
});

vi.mock('../../cache.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../../cache.js')>();

	return {
		...actual,
		getCache: vi.fn(actual.getCache),
		getCacheValue: vi.fn(actual.getCacheValue),
		setCacheValue: vi.fn(actual.setCacheValue),
	};
});

vi.mock('../../services/users.js', () => ({
	UsersService: vi.fn(),
}));

vi.mock('../../services/roles.js', () => ({
	RolesService: vi.fn(),
}));

vi.mock('../../services/policies.js', () => ({
	PoliciesService: vi.fn(),
}));

beforeEach(() => {
	UsersService.prototype.readOne = vi.fn();
	RolesService.prototype.readOne = vi.fn();
	RolesService.prototype.readMany = vi.fn();
	PoliciesService.prototype.readMany = vi.fn();
});

test('Returns filter context for current user', async () => {
	const user = {};

	const dynamicVariableContext: DynamicVariableContext = {
		$CURRENT_USER: new Set(['email']),
		$CURRENT_ROLE: new Set(),
		$CURRENT_ROLES: new Set(),
		$CURRENT_POLICIES: new Set(),
	};

	vi.mocked(UsersService.prototype.readOne).mockResolvedValue(user);

	const res = await fetchDynamicVariableData(
		{
			accountability: { user: 'user', roles: [] as string[] } as Accountability,
			policies: [],
			dynamicVariableContext,
		},
		{} as Context,
	);

	expect(res['$CURRENT_USER']).toBe(user);
	expect(UsersService.prototype.readOne).toHaveBeenCalledWith('user', { fields: ['email'] });
});

test('Returns filter context for current role', async () => {
	const role = {};

	const dynamicVariableContext: DynamicVariableContext = {
		$CURRENT_USER: new Set(),
		$CURRENT_ROLE: new Set(['name']),
		$CURRENT_ROLES: new Set(),
		$CURRENT_POLICIES: new Set(),
	};

	vi.mocked(RolesService.prototype.readOne).mockResolvedValue(role);

	const res = await fetchDynamicVariableData(
		{
			dynamicVariableContext,
			accountability: { role: 'role', roles: [] as string[] } as Accountability,
			policies: [],
		},
		{} as Context,
	);

	expect(res['$CURRENT_ROLE']).toBe(role);
	expect(RolesService.prototype.readOne).toHaveBeenCalledWith('role', { fields: ['name'] });
});

test('Returns filter context for current policies', async () => {
	const policies: any[] = [];

	const dynamicVariableContext: DynamicVariableContext = {
		$CURRENT_USER: new Set(),
		$CURRENT_ROLE: new Set(),
		$CURRENT_ROLES: new Set(),
		$CURRENT_POLICIES: new Set(['name']),
	};

	vi.mocked(PoliciesService.prototype.readMany).mockResolvedValue(policies);

	const res = await fetchDynamicVariableData(
		{
			dynamicVariableContext,
			accountability: { roles: [] as string[] } as Accountability,
			policies: ['policy-1'],
		},
		{} as Context,
	);

	expect(res['$CURRENT_POLICIES']).toBe(policies);
	expect(PoliciesService.prototype.readMany).toHaveBeenCalledWith(['policy-1'], { fields: ['name', 'id'] });
});

describe('Reuse within a request', () => {
	const options = {
		accountability: { user: 'user', roles: [] as string[] } as unknown as Accountability,
		policies: [],
		dynamicVariableContext: {
			$CURRENT_USER: new Set(['organization']),
			$CURRENT_ROLE: new Set<string>(),
			$CURRENT_ROLES: new Set<string>(),
			$CURRENT_POLICIES: new Set<string>(),
		},
	};

	const context = { knex: mainDatabase as unknown as Knex, schema: {} as SchemaOverview } as Context;

	function inRequest(callback: () => Promise<unknown>) {
		let result!: Promise<unknown>;
		const req = { method: 'GET', path: '/items/posts' } as Request;
		requestMemoMiddleware(req, new EventEmitter() as unknown as Response, () => (result = callback()));
		return result;
	}

	let actualEnv: typeof useEnv;

	beforeEach(() => {
		vi.mocked(UsersService.prototype.readOne).mockResolvedValue({ organization: 1 });

		// Response caching off, whatever the environment running the tests says
		actualEnv = vi.mocked(useEnv).getMockImplementation()!;
		vi.mocked(useEnv).mockImplementation(() => ({ ...actualEnv(), CACHE_ENABLED: false }));
		vi.mocked(getCache).mockReturnValue({ cache: null } as ReturnType<typeof getCache>);
	});

	afterEach(() => {
		emitter.offAll();
		vi.mocked(useEnv).mockImplementation(actualEnv);
		vi.mocked(getCache).mockReset();
		vi.mocked(getCacheValue).mockReset();
		vi.mocked(setCacheValue).mockReset();
	});

	test('Loads the current user once', async () => {
		await inRequest(async () => {
			await fetchDynamicVariableData(options, context);
			await fetchDynamicVariableData(options, context);
		});

		expect(UsersService.prototype.readOne).toHaveBeenCalledOnce();
	});

	test("Loads every time when the lookup uses the caller's own access", async () => {
		const callerContext = { ...context, accountability: options.accountability };

		await inRequest(async () => {
			await fetchDynamicVariableData(options, context);
			await fetchDynamicVariableData(options, callerContext);
			await fetchDynamicVariableData(options, callerContext);
		});

		expect(UsersService.prototype.readOne).toHaveBeenCalledTimes(3);
	});

	test.each(['users.query', 'users.read', '*.read'])(
		'Loads every time when a "%s" filter hook is registered',
		async (event) => {
			emitter.onFilter(event, (payload) => payload);

			await inRequest(async () => {
				await fetchDynamicVariableData(options, context);
				await fetchDynamicVariableData(options, context);
			});

			expect(UsersService.prototype.readOne).toHaveBeenCalledTimes(2);
		},
	);

	test('Loads every time when a "users.read" action hook is registered', async () => {
		emitter.onAction('users.read', () => {});

		await inRequest(async () => {
			await fetchDynamicVariableData(options, context);
			await fetchDynamicVariableData(options, context);
		});

		expect(UsersService.prototype.readOne).toHaveBeenCalledTimes(2);
	});

	test('Does not reuse a result loaded while a hook was registered', async () => {
		const hook = (payload: unknown) => payload;

		vi.mocked(UsersService.prototype.readOne).mockImplementationOnce(async () => {
			emitter.onFilter('users.read', hook);
			return { organization: 2 };
		});

		await inRequest(async () => {
			await fetchDynamicVariableData(options, context);
			emitter.offFilter('users.read', hook);
			await fetchDynamicVariableData(options, context);
		});

		expect(UsersService.prototype.readOne).toHaveBeenCalledTimes(2);
	});

	test('Does not reuse a result loaded while a hook was briefly registered', async () => {
		const hook = (payload: unknown) => payload;

		vi.mocked(UsersService.prototype.readOne).mockImplementationOnce(async () => {
			emitter.onFilter('users.read', hook);
			emitter.offFilter('users.read', hook);
			return { organization: 2 };
		});

		await inRequest(async () => {
			await fetchDynamicVariableData(options, context);
			await fetchDynamicVariableData(options, context);
		});

		expect(UsersService.prototype.readOne).toHaveBeenCalledTimes(2);
	});

	test('Loads every time on a connection other than the main one', async () => {
		const otherContext = { ...context, knex: { isTransaction: false } as unknown as Knex };

		await inRequest(async () => {
			await fetchDynamicVariableData(options, otherContext);
			await fetchDynamicVariableData(options, otherContext);
		});

		expect(UsersService.prototype.readOne).toHaveBeenCalledTimes(2);
	});

	test('Leaves reuse to the response cache when it is on', async () => {
		vi.mocked(useEnv).mockImplementation(() => ({ ...actualEnv(), CACHE_ENABLED: true }));

		const stored = new Map<string, any>();
		vi.mocked(getCache).mockReturnValue({ cache: {} } as ReturnType<typeof getCache>);
		vi.mocked(getCacheValue).mockImplementation(async (_cache, key) => stored.get(key));
		vi.mocked(setCacheValue).mockImplementation(async (_cache, key, value) => void stored.set(key, value));

		const results = await inRequest(async () => {
			const first = await fetchDynamicVariableData(options, context);

			// Another request updates the cached entry
			for (const key of stored.keys()) stored.set(key, { organization: 2 });

			return [first, await fetchDynamicVariableData(options, context)];
		});

		expect(results).toEqual([
			expect.objectContaining({ $CURRENT_USER: { organization: 1 } }),
			expect.objectContaining({ $CURRENT_USER: { organization: 2 } }),
		]);
	});
});
