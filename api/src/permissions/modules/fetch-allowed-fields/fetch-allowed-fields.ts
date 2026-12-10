import type { Accountability, PermissionsAction } from '@directus/types';
import { uniq } from 'lodash-es';
import { withShadowCollection } from '../../../versioning/schema.js';
import { fetchPermissions } from '../../lib/fetch-permissions.js';
import { fetchPolicies } from '../../lib/fetch-policies.js';
import type { Context } from '../../types.js';

export interface FetchAllowedFieldsOptions {
	collection: string;
	action: PermissionsAction;
	accountability: Pick<Accountability, 'user' | 'role' | 'roles' | 'ip' | 'app'>;
	/** Include the fields the shadow table of the collection allows, which can be read from its versions */
	versioned?: boolean | undefined;
}

/**
 * Look up all fields that are allowed to be used for the given collection and action for the given
 * accountability object
 *
 * Done by looking up all available policies for the current accountability object, and reading all
 * permissions that exist for the collection+action+policy combination
 */
export async function fetchAllowedFields(
	{ accountability, action, collection, versioned }: FetchAllowedFieldsOptions,
	{ knex, schema }: Context,
): Promise<string[]> {
	const policies = await fetchPolicies(accountability, { knex, schema });

	const collections = versioned ? withShadowCollection(schema, collection) : [collection];

	const permissions = await fetchPermissions({ action, collections, policies, accountability }, { knex, schema });

	const allowedFields = [];

	for (const { fields } of permissions) {
		if (!fields) continue;
		allowedFields.push(...fields);
	}

	return uniq(allowedFields).filter(
		(field) => field === '*' || field in (schema.collections[collection]?.fields ?? {}),
	);
}
