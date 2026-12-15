import type { Accountability, PermissionsAction } from '@directus/types';
import { isAdmin } from '../../utils/is-admin.js';
import type { Access, CollectionKey, Context, RawAccess, RawRule, Rule } from '../types.js';
import { extractRequiredDynamicVariableContextForPermissions } from '../utils/extract-required-dynamic-variable-context.js';
import { fetchDynamicVariableData } from '../utils/fetch-dynamic-variable-data.js';
import { fetchRawPermissions } from '../utils/fetch-raw-permissions.js';
import { processPermissions } from '../utils/process-permissions.js';
import { fetchPolicies } from './fetch-policies.js';

export interface FetchRulesOptions<A extends PermissionsAction = 'read'> {
	accountability: Accountability | null;
	/** Fetched besides `read` */
	action?: A;
	/** Leaves out the rules of related collections, which `_some` and `_none` conditions are run with */
	collections?: CollectionKey[];
	/** Required wherever the filters are applied */
	resolveDynamicVariables?: boolean;
}

/**
 * Rules of the accountability per action and collection, including the minimal app permissions, with their dynamic
 * variables resolved. `null` for admins and the system, which have full access
 */
export async function fetchRules<A extends PermissionsAction = 'read'>(
	options: FetchRulesOptions<A> & { resolveDynamicVariables: true },
	context: Context,
): Promise<Access<A> | null>;
/**
 * Rules of the accountability per action and collection, including the minimal app permissions. Their dynamic variables
 * are left as is, so only their fields can be relied on. `null` for admins and the system, which have full access
 */
export async function fetchRules<A extends PermissionsAction = 'read'>(
	options: FetchRulesOptions<A>,
	context: Context,
): Promise<RawAccess<A> | null>;
export async function fetchRules<A extends PermissionsAction = 'read'>(
	options: FetchRulesOptions<A>,
	context: Context,
): Promise<Access<A> | RawAccess<A> | null> {
	const {
		accountability,
		action = 'read',
		collections,
		resolveDynamicVariables,
	}: FetchRulesOptions<PermissionsAction> = options;

	if (isAdmin(accountability)) return null;

	const policies = await fetchPolicies(accountability, context);

	// read is always needed as a pre-req for any action
	let permissions = await fetchRawPermissions({ action: 'read', policies, accountability, collections }, context);

	if (action !== 'read') {
		permissions = [
			...permissions,
			...(await fetchRawPermissions({ action, policies, accountability, collections }, context)),
		];
	}

	if (resolveDynamicVariables) {
		const dynamicVariableContext = extractRequiredDynamicVariableContextForPermissions(permissions);

		const permissionsContext = await fetchDynamicVariableData(
			{ accountability, policies, dynamicVariableContext },
			context,
		);

		permissions = processPermissions({ permissions, accountability, permissionsContext });
	}

	const access: Record<string, Map<CollectionKey, Rule[]>> = { read: new Map(), [action]: new Map() };

	for (const permission of permissions) {
		// Typed as resolved either way: without `resolveDynamicVariables`, the overload returns `RawAccess` instead
		const rule = { ...permission, fields: new Set(permission.fields) } as RawRule as Rule;
		const actionRules = access[rule.action]!;
		const collectionRules = actionRules.get(rule.collection);

		if (collectionRules) {
			collectionRules.push(rule);
		} else {
			actionRules.set(rule.collection, [rule]);
		}
	}

	return access as Access<A>;
}
