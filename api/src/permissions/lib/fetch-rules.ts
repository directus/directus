import type { Accountability, PermissionsAction } from '@directus/types';
import { isAdmin } from '../../utils/is-admin.js';
import type { Access, ActionRules, CollectionKey, Context, Rule } from '../types.js';
import { fetchPermissions } from './fetch-permissions.js';
import { fetchPolicies } from './fetch-policies.js';

export interface FetchRulesOptions {
	accountability: Accountability | null;
	/** Action to fetch the rules of besides `read`, which is always fetched */
	action?: PermissionsAction;
}

/**
 * Rules of the accountability per collection and action, with the dynamic variables of their filters replaced and the
 * minimal app and share permissions applied. `null` for admins and the system, which have access to everything.
 */
// TODO-CEW:
// - cache the access. Its filters are processed for the accountability, so either cache it per user, or cache the raw
//   rules per policies + app and process the dynamic variables on top
// - expand `*` to the fields of the collection (of the live collection for shadow tables) to drop the `*` checks
// - merge the fields of rules with identical filters here, once per request, instead of `dedupeAccess` in `getCases`
export async function fetchRules(options: FetchRulesOptions, context: Context): Promise<Access | null> {
	const { accountability, action = 'read' } = options;

	if (isAdmin(accountability)) return null;

	const policies = await fetchPolicies(accountability, context);

	const fetchActionRules = async (action: PermissionsAction): Promise<ActionRules> => {
		const permissions = await fetchPermissions({ action, policies, accountability }, context);
		const rules = new Map<CollectionKey, Rule[]>();

		for (const { collection, fields, permissions: filter } of permissions) {
			rules.set(collection, [...(rules.get(collection) ?? []), { filter: filter ?? {}, fields: new Set(fields) }]);
		}

		return rules;
	};

	const access: Access = { read: await fetchActionRules('read') };

	if (action !== 'read') access[action] = await fetchActionRules(action);

	return access;
}
