import type { Accountability, Permission, PermissionsAction } from '@directus/types';
import { isAdmin } from '../../../utils/is-admin.js';
import { fetchPermissions } from '../../lib/fetch-permissions.js';
import { fetchPolicies } from '../../lib/fetch-policies.js';
import type { Context } from '../../types.js';
import { fetchRawPermissions } from '../../utils/fetch-raw-permissions.js';

type CollectionRules = ReadonlyMap<string, readonly Permission[]>;

export type Rules<A extends PermissionsAction = PermissionsAction> = { readonly [K in 'read' | A]: CollectionRules };

export interface FetchRulesOptions<A extends PermissionsAction> {
	accountability: Accountability | null;
	action: A;
	/** Default: all collections */
	collections?: string[];
	/** Defaults to true; when false, rows come back with their dynamic variables as written */
	resolveDynamicVariables?: boolean;
}

/**
 * Fetches the permissions for `read` and `action` once, keyed by action, then by collection. `null` in place of the
 * rules means full access. A collection with no permissions is missing from its map, so it has no access.
 */
export async function fetchRules<A extends PermissionsAction>(
	options: FetchRulesOptions<A>,
	context: Pick<Context, 'knex' | 'schema'>,
): Promise<Rules<A> | null> {
	const { accountability, action, collections, resolveDynamicVariables = true } = options;

	if (isAdmin(accountability)) return null;

	const policies = await fetchPolicies(accountability, context);
	const actions: PermissionsAction[] = action === 'read' ? ['read'] : ['read', action];
	const rules: Record<string, CollectionRules> = {};

	await Promise.all(
		actions.map(async (fetchedAction) => {
			const fetchOptions = { action: fetchedAction, policies, accountability, ...(collections && { collections }) };

			// Doesn't use fetchPermissions' bypassDynamicVariableProcessing, which also drops the minimal app permissions
			const permissions = resolveDynamicVariables
				? await fetchPermissions(fetchOptions, context)
				: await fetchRawPermissions(fetchOptions, context);

			const byCollection = new Map<string, Permission[]>();

			for (const permission of permissions) {
				const collectionPermissions = byCollection.get(permission.collection);

				if (collectionPermissions) {
					collectionPermissions.push(permission);
				} else {
					byCollection.set(permission.collection, [permission]);
				}
			}

			rules[fetchedAction] = byCollection;
		}),
	);

	return rules as Rules<A>;
}
