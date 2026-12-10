import { EventEmitter } from 'node:events';
import type { Accountability, SchemaOverview } from '@directus/types';
import type { Request, Response } from 'express';
import type { Knex } from 'knex';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import emitter from '../../emitter.js';
import { PoliciesService } from '../../services/policies.js';
import { RolesService } from '../../services/roles.js';
import { UsersService } from '../../services/users.js';
import type { Context } from '../types.js';
import type { DynamicVariableContext } from './extract-required-dynamic-variable-context.js';
import { fetchDynamicVariableData } from './fetch-dynamic-variable-data.js';
import { requestMemoMiddleware } from './request-memo.js';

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

	const context = { knex: {} as Knex, schema: {} as SchemaOverview } as Context;

	function inRequest(callback: () => Promise<unknown>) {
		let result!: Promise<unknown>;
		requestMemoMiddleware({} as Request, new EventEmitter() as unknown as Response, () => (result = callback()));
		return result;
	}

	beforeEach(() => {
		vi.mocked(UsersService.prototype.readOne).mockResolvedValue({ organization: 1 });
	});

	afterEach(() => {
		emitter.offAll();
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

	test.each(['users.query', 'users.read'])('Loads every time when a "%s" filter hook is registered', async (event) => {
		emitter.onFilter(event, (payload) => payload);

		await inRequest(async () => {
			await fetchDynamicVariableData(options, context);
			await fetchDynamicVariableData(options, context);
		});

		expect(UsersService.prototype.readOne).toHaveBeenCalledTimes(2);
	});
});
