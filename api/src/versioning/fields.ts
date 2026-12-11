import { InvalidQueryError } from '@directus/errors';
import { VERSION_FIELD, VERSION_SYSTEM_FIELDS } from '../services/version-tables/constants.js';

/**
 * Whether the field is a version system field, `directus_version.<key>` with a key that exists
 */
export function isVersionSystemField(field: string) {
	const prefix = `${VERSION_FIELD}.`;
	return field.startsWith(prefix) && Object.hasOwn(VERSION_SYSTEM_FIELDS, field.slice(prefix.length));
}

/**
 * Column of a `directus_version.<key>` field in the shadow table, other fields are returned as is. Throws for keys that
 * don't exist.
 */
export function toVersionSystemColumn(field: string) {
	if (field !== VERSION_FIELD && !field.startsWith(`${VERSION_FIELD}.`)) return field;

	const key = field.slice(VERSION_FIELD.length + 1);
	assertSystemColumn(key);

	return VERSION_SYSTEM_FIELDS[key];
}

export type SystemKey = keyof typeof VERSION_SYSTEM_FIELDS;

/**
 * Throws for keys of `directus_version` that don't exist
 */
export function assertSystemColumn(key: string): asserts key is SystemKey {
	if (!Object.hasOwn(VERSION_SYSTEM_FIELDS, key)) {
		throw new InvalidQueryError({ reason: `"${VERSION_FIELD}.${key}" doesn't exist` });
	}
}
