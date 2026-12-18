import { useEnv } from '@directus/env';
import type { Accountability } from '@directus/types';
import { getSimpleHash } from '@directus/utils';
import { getCache, getCacheValue, setCacheValue } from '../../cache.js';
import getDatabase from '../../database/index.js';
import emitter from '../../emitter.js';
import type { Context } from '../types.js';
import { type DynamicVariableContext } from './extract-required-dynamic-variable-context.js';
import { withRequestMemo } from './request-memo.js';

const EVENT_SCOPES: Record<keyof DynamicVariableContext, string> = {
	$CURRENT_USER: 'users',
	$CURRENT_ROLE: 'roles',
	$CURRENT_ROLES: 'roles',
	$CURRENT_POLICIES: 'policies',
};

export interface FetchDynamicVariableContext {
	accountability: Pick<Accountability, 'user' | 'role' | 'roles'>;
	policies: string[];
	dynamicVariableContext: DynamicVariableContext;
}

export async function fetchDynamicVariableData(options: FetchDynamicVariableContext, context: Context) {
	const { UsersService } = await import('../../services/users.js');
	const { RolesService } = await import('../../services/roles.js');
	const { PoliciesService } = await import('../../services/policies.js');

	const contextData: Record<string, any> = {};

	if (options.accountability.user && (options.dynamicVariableContext.$CURRENT_USER?.size ?? 0) > 0) {
		contextData['$CURRENT_USER'] = await fetchContextData(
			'$CURRENT_USER',
			options.dynamicVariableContext,
			{ user: options.accountability.user },
			async (fields) => {
				const usersService = new UsersService(context);

				return await usersService.readOne(options.accountability.user!, {
					fields,
				});
			},
			context,
		);
	}

	if (options.accountability.role && (options.dynamicVariableContext.$CURRENT_ROLE?.size ?? 0) > 0) {
		contextData['$CURRENT_ROLE'] = await fetchContextData(
			'$CURRENT_ROLE',
			options.dynamicVariableContext,
			{ role: options.accountability.role },
			async (fields) => {
				const rolesService = new RolesService(context);

				return await rolesService.readOne(options.accountability.role!, {
					fields,
				});
			},
			context,
		);
	}

	if (
		options.accountability.roles &&
		options.accountability.roles.length > 0 &&
		(options.dynamicVariableContext.$CURRENT_ROLES?.size ?? 0) > 0
	) {
		contextData['$CURRENT_ROLES'] = await fetchContextData(
			'$CURRENT_ROLES',
			options.dynamicVariableContext,
			{ roles: options.accountability.roles },
			async (fields) => {
				const rolesService = new RolesService(context);

				return await rolesService.readMany(options.accountability.roles, {
					fields,
				});
			},
			context,
		);
	}

	if (options.policies.length > 0) {
		if ((options.dynamicVariableContext.$CURRENT_POLICIES?.size ?? 0) > 0) {
			// Always add the id field
			options.dynamicVariableContext.$CURRENT_POLICIES.add('id');

			contextData['$CURRENT_POLICIES'] = await fetchContextData(
				'$CURRENT_POLICIES',
				options.dynamicVariableContext,
				{ policies: options.policies },
				async (fields) => {
					const policiesService = new PoliciesService(context);

					return await policiesService.readMany(options.policies, {
						fields,
					});
				},
				context,
			);
		} else {
			// Always create entries for the policies with the `id` field present
			contextData['$CURRENT_POLICIES'] = options.policies.map((id) => ({ id }));
		}
	}

	return contextData;
}

async function fetchContextData(
	key: keyof DynamicVariableContext,
	permissionContext: DynamicVariableContext,
	cacheContext: Record<string, any>,
	fetch: (fields: string[]) => Promise<Record<string, any>>,
	context: Context,
) {
	const load = () => loadContextData(key, permissionContext, cacheContext, fetch);
	const scope = EVENT_SCOPES[key];

	// Read hooks can change or deny each lookup, so their results are never reused
	const hasReadHooks = () =>
		emitter.countFilterListeners(`${scope}.query`) +
			emitter.countFilterListeners(`${scope}.read`) +
			emitter.countActionListeners(`${scope}.read`) >
		0;

	// Reuse is limited to plain lookups on the main connection, where writes are detected. Lookups
	// with the caller's own access can be masked by field permissions, and with response caching on
	// an old value could end up in a cached response.
	if (context.accountability || context.knex !== getDatabase() || useEnv().CACHE_ENABLED || hasReadHooks()) {
		return await load();
	}

	const listenerChanges = emitter.listenerChanges;
	const memoKey = `dynamic-variable-${key}-${JSON.stringify({ ...cacheContext, fields: Array.from(permissionContext[key]!) })}`;

	// A hook added while loading may have shaped the result, even if it was removed again
	return await withRequestMemo(memoKey, context, load, () => emitter.listenerChanges === listenerChanges);
}

async function loadContextData(
	key: keyof DynamicVariableContext,
	permissionContext: DynamicVariableContext,
	cacheContext: Record<string, any>,
	fetch: (fields: string[]) => Promise<Record<string, any>>,
) {
	const { cache } = getCache();
	const { CACHE_ENABLED } = useEnv();

	const fields = Array.from(permissionContext[key]!);

	const cacheKey = cache
		? `filter-context-${key.slice(1)}-${getSimpleHash(JSON.stringify({ ...cacheContext, fields }))}`
		: '';

	let data = undefined;

	if (cache) {
		data = await getCacheValue(cache, cacheKey);
	}

	if (!data) {
		data = await fetch(fields);

		if (cache && CACHE_ENABLED) {
			await setCacheValue(cache, cacheKey, data);
		}
	}

	return data;
}
