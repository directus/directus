import { InvalidPayloadError } from '@directus/errors';
import { isPlainObject } from 'lodash-es';
import {
	LINK_TABLE_PREFIX,
	SHADOW_TABLE_PREFIX,
	UNION_COLLECTION_PREFIX,
	VERSION_FIELD,
	VERSION_REFERENCE_PREFIX,
	VERSION_SYSTEM_FIELDS,
} from './constants.js';

export function isVersioningTable(table: string) {
	return table.startsWith(SHADOW_TABLE_PREFIX) || table.startsWith(LINK_TABLE_PREFIX);
}

/**
 * Whether the collection reads live items together with their versions, which only exists in queries
 */
export function isUnionCollection(collection: string) {
	return collection.startsWith(UNION_COLLECTION_PREFIX);
}

export function isVersionSystemField(field: string) {
	return (
		(Object.values(VERSION_SYSTEM_FIELDS) as string[]).includes(field) || field.startsWith(VERSION_REFERENCE_PREFIX)
	);
}

/**
 * Move the keys of the `directus_version` object back into the system columns of a shadow table row. Only the top
 * level is unformatted, as nested values are field values like JSON that have to be kept as is.
 */
export function flattenVersionSystemFields(payload: Record<string, unknown>): Record<string, any> {
	const { [VERSION_FIELD]: system, ...result } = payload;

	if (!isPlainObject(system)) return payload;

	for (const [key, value] of Object.entries(system as Record<string, unknown>)) {
		const column = VERSION_SYSTEM_FIELDS[key as keyof typeof VERSION_SYSTEM_FIELDS];

		if (column === undefined) {
			throw new InvalidPayloadError({ reason: `"${VERSION_FIELD}.${key}" isn't a version system field` });
		}

		result[column] = value;
	}

	return result;
}

/**
 * Reject field names that collide with the shadow table columns of a versioned collection. Has to run before the live
 * schema is changed, as MySQL, MariaDB, CockroachDB and Oracle can't roll back DDL once the version table sync fails.
 */
export function assertVersionSystemField(collection: string, field: string) {
	if (isVersionSystemField(field)) {
		throw new InvalidPayloadError({
			reason: `Field "${field}" in collection "${collection}" conflicts with a reserved versioning field name`,
		});
	}
}
