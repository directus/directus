import type { Accountability, PermissionsAction, SchemaOverview } from '@directus/types';
import { uniq } from 'lodash-es';
import { fetchPermissions } from '../../lib/fetch-permissions.js';
import { fetchPolicies } from '../../lib/fetch-policies.js';
import type { Context } from '../../types.js';

export interface FetchAllowedFieldsOptions {
	collection: string;
	action: PermissionsAction;
	accountability: Pick<Accountability, 'user' | 'role' | 'roles' | 'ip' | 'app'>;
}

/**
 * Look up all fields that are allowed to be used for the given collection and action for the given
 * accountability object
 *
 * Done by looking up all available policies for the current accountability object, and reading all
 * permissions that exist for the collection+action+policy combination
 */
export async function fetchAllowedFields(
	{ accountability, action, collection }: FetchAllowedFieldsOptions,
	{ knex, schema }: Context,
): Promise<string[]> {
	const policies = await fetchPolicies(accountability, { knex, schema });

	const permissions = await fetchPermissions(
		{ action, collections: [collection], policies, accountability },
		{ knex, schema },
	);

	return getAllowedFields(
		permissions.flatMap(({ fields }) => fields ?? []),
		collection,
		schema,
	);
}

/**
 * The given fields that the collection has, and `*` for all of them
 */
export function getAllowedFields(fields: string[], collection: string, schema: SchemaOverview): string[] {
	return uniq(fields).filter((field) => field === '*' || field in (schema.collections[collection]?.fields ?? {}));
}
