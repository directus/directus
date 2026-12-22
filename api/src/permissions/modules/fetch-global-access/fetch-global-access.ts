import type { Accountability, GlobalAccess } from '@directus/types';
import {
	fetchGlobalAccessForRoles as _fetchGlobalAccessForRoles,
	fetchGlobalAccessForUser as _fetchGlobalAccessForUser,
} from '@directus/utils/node';
import type { Knex } from 'knex';
import { withCache } from '../../utils/with-cache.js';

interface FetchGlobalAccessContext {
	knex: Knex;
}

const fetchGlobalAccessForRoles = withCache('global-access-roles', _fetchGlobalAccessForRoles, (roles, { ip }) => ({
	roles,
	ip,
}));

const fetchGlobalAccessForUser = withCache('global-access-user', _fetchGlobalAccessForUser, (user, { ip }) => ({
	user,
	ip,
}));

/**
 * Re-implements fetchGlobalAccess to add caching, fetches roles and user info separately so they can be cached and reused individually.
 * The combined result isn't cached: a cache server may hold a role entry for a short while after a clear, and caching
 * the combination would store that outdated entry under a new key in Redis, where it outlives the local copy.
 */
export async function fetchGlobalAccess(
	accountability: Pick<Accountability, 'user' | 'roles' | 'ip'>,
	context: FetchGlobalAccessContext,
): Promise<GlobalAccess> {
	const access = await fetchGlobalAccessForRoles(accountability.roles, { knex: context.knex, ip: accountability.ip });

	if (accountability.user !== undefined) {
		const userAccess = await fetchGlobalAccessForUser(accountability.user, {
			knex: context.knex,
			ip: accountability.ip,
		});

		// If app/admin is already true, keep it true. Returns a new object, as `access` may be the cached role entry.
		return { ...access, app: access.app || userAccess.app, admin: access.admin || userAccess.admin };
	}

	return access;
}
