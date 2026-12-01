import type { SchemaOverview } from '@directus/types';

/**
 * Determine if a filter is relational.
 *
 * A filter is considered relational if it follows a path into another collection, or targets an alias field.
 *
 * @param schema - The schema overview
 * @param collection - The collection the filter is applied to.
 * @param filterPath - The field keys of a single filter entry (e.g. the output of `getFilterPath`).
 *   Nested keys are collected until an operator (`_eq`, `_in`, etc.) is encountered.
 *   `_some` and `_none` are exceptions and remain part of the path.
 *
 * @example
 * ```ts
 * // { title: { _eq: 'Hello' } }
 * isRelationalFilter(schema, 'articles', ['title']); // false
 *
 * // { 'year(date_created)': { _eq: 2024 } }
 * isRelationalFilter(schema, 'articles', ['year(date_created)']); // false
 *
 * // { author: { name: { _eq: 'Rijk' } } }
 * isRelationalFilter(schema, 'articles', ['author', 'name']); // true
 *
 * // { links: { _some: { url: { _contains: 'directus' } } } }
 * isRelationalFilter(schema, 'articles', ['links', '_some', 'url']); // true
 *
 * // { links: { _null: true } } where `links` is an o2m alias field
 * isRelationalFilter(schema, 'articles', ['links']); // true
 * ```
 */
export function isRelationalFilter(schema: SchemaOverview, collection: string, filterPath: string[]) {
	return filterPath.length > 1 || schema.collections[collection]?.fields[filterPath[0]!]?.type === 'alias';
}
