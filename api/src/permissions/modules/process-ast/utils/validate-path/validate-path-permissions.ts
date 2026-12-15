import type { Permission } from '@directus/types';
import { VERSION_FIELD } from '../../../../../services/version-tables/constants.js';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../../../utils/create-error.js';

/**
 * Throws if the permissions of the `grantedBy` collections, combined, don't grant access to the collection or any of the
 * fields. Version system fields, `directus_version.<key>`, aren't fields of the collection and only require access to it.
 */
export function validatePathPermissions(
	path: string,
	permissions: Permission[],
	collection: string,
	fields: Set<string>,
	grantedBy: string[] = [collection],
) {
	const permissionsForCollection = permissions.filter((permission) => grantedBy.includes(permission.collection));

	if (permissionsForCollection.length === 0) {
		throw createCollectionForbiddenError(path, collection);
	}

	// Set of all fields that are allowed to be queried combined
	const allowedFields: Set<string> = new Set();

	for (const { fields } of permissionsForCollection) {
		if (!fields) {
			continue;
		}

		for (const field of fields) {
			if (field === '*') {
				// Early exit in case all fields are allowed
				return;
			}

			allowedFields.add(field);
		}
	}

	const requestedFields = Array.from(fields).filter(
		(field) => field !== VERSION_FIELD && !field.startsWith(`${VERSION_FIELD}.`),
	);

	const forbiddenFields = allowedFields.has('*')
		? []
		: requestedFields.filter((field) => allowedFields.has(field) === false);

	if (forbiddenFields.length > 0) {
		throw createFieldsForbiddenError(path, collection, forbiddenFields);
	}
}
