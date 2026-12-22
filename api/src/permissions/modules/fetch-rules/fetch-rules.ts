import type { Accountability, Permission, PermissionsAction } from '@directus/types';
import { isAdmin } from '../../../utils/is-admin.js';
import { fetchPermissions } from '../../lib/fetch-permissions.js';
import { fetchPolicies } from '../../lib/fetch-policies.js';
import type { Context } from '../../types.js';
import { fetchRawPermissions } from '../../utils/fetch-raw-permissions.js';
import { hasItemPermissions } from '../../utils/has-item-permissions.js';

/** A collection's permissions for one action, with the fields they allow */
export interface CollectionRules {
	/** In fetch order */
	permissions: readonly Permission[];
	/** Every field a permission allows, in rule order; `null` when one allows `*` */
	allowedFields: ReadonlySet<string> | null;
	/** The subset of `allowedFields` that a permission without an item rule allows; `null` when one allows `*` */
	unconditionalFields: ReadonlySet<string> | null;
}

/** By collection; a collection without permissions is missing, so it has no access */
export type RuleMap = ReadonlyMap<string, CollectionRules>;

export type Rules<A extends PermissionsAction = PermissionsAction> = { readonly [K in 'read' | A]: RuleMap };

export interface FetchRulesOptions<A extends PermissionsAction> {
	accountability: Accountability | null;
	action: A;
	/** Default: all collections */
	collections?: string[];
	/** Defaults to true; when false, rows come back with their dynamic variables as written */
	resolveDynamicVariables?: boolean;
}

/**
 * Fetches the permissions for `read` and `action` once, keyed by action, then by collection, with the fields they
 * allow. `null` in place of the rules means full access. A collection with no permissions is missing from its map, so
 * it has no access.
 */
export async function fetchRules<A extends PermissionsAction>(
	options: FetchRulesOptions<A>,
	context: Pick<Context, 'knex' | 'schema'>,
): Promise<Rules<A> | null> {
	const { accountability, action, collections, resolveDynamicVariables = true } = options;

	if (isAdmin(accountability)) return null;

	const policies = await fetchPolicies(accountability, context);
	const actions: PermissionsAction[] = action === 'read' ? ['read'] : ['read', action];
	const rules: Record<string, RuleMap> = {};

	await Promise.all(
		actions.map(async (fetchedAction) => {
			const fetchOptions = { action: fetchedAction, policies, accountability, ...(collections && { collections }) };

			// Doesn't use fetchPermissions' bypassDynamicVariableProcessing, which also drops the minimal app permissions
			const permissions = resolveDynamicVariables
				? await fetchPermissions(fetchOptions, context)
				: await fetchRawPermissions(fetchOptions, context);

			const ruleMap = new Map<
				string,
				{ permissions: Permission[]; allowedFields: Set<string> | null; unconditionalFields: Set<string> | null }
			>();

			for (const permission of permissions) {
				let collectionRules = ruleMap.get(permission.collection);

				if (!collectionRules) {
					collectionRules = { permissions: [], allowedFields: new Set(), unconditionalFields: new Set() };
					ruleMap.set(permission.collection, collectionRules);
				}

				const fields = permission.fields ?? [];
				const isUnconditional = !hasItemPermissions(permission);

				collectionRules.permissions.push(permission);

				// `null` stands for every field, from the first `*` on
				if (fields.includes('*')) {
					collectionRules.allowedFields = null;

					if (isUnconditional) {
						collectionRules.unconditionalFields = null;
					}

					continue;
				}

				for (const field of fields) {
					collectionRules.allowedFields?.add(field);

					if (isUnconditional) {
						collectionRules.unconditionalFields?.add(field);
					}
				}
			}

			rules[fetchedAction] = ruleMap;
		}),
	);

	return rules as Rules<A>;
}
