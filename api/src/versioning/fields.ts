import { InvalidQueryError } from '@directus/errors';
import type { Aggregate } from '@directus/types';
import { VERSION_FIELD, VERSION_SYSTEM_FIELDS } from '../services/version-tables/constants.js';

/**
 * Whether the field refers to the version system fields, either `directus_version` itself or one of its keys
 */
export function isSystemField(field: string) {
	return field === VERSION_FIELD || field.startsWith(`${VERSION_FIELD}.`);
}

/**
 * Column of a `directus_version.<key>` field in the shadow table, other fields are returned as is
 */
export function toSystemColumn(field: string) {
	if (!isSystemField(field)) return field;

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

/**
 * Map a sort on version system fields to its column, keeping the direction
 */
export function rewriteSort(sort: string) {
	const descending = sort.startsWith('-');

	return `${descending ? '-' : ''}${toSystemColumn(descending ? sort.slice(1) : sort)}`;
}

/**
 * Apply `map` to the fields of every aggregate function
 */
export function mapAggregate(aggregate: Aggregate, map: (fields: string[]) => string[]): Aggregate {
	return Object.fromEntries(Object.entries(aggregate).map(([func, fields]) => [func, map(fields ?? [])]));
}
