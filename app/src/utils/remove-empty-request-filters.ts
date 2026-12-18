import type { Filter } from '@directus/types';
import { isPlainObject } from 'lodash-es';
import { removeEmptyDeepFilterParts, removeEmptyFilterParts } from './remove-empty-filter-parts';

type QueryLike = Record<string, unknown>;

/**
 * Removes the empty parts of the `filter` and `deep` of a request's query, whether it's sent as params or in the body
 * (`{ query: {...} }`). Saved bookmarks, presets and panels can hold empty groups from before the API refused them.
 */
export function removeEmptyRequestFilters<T extends { params?: unknown; data?: unknown }>(config: T): T {
	const params = isPlainObject(config.params) ? removeFromQuery(config.params as QueryLike) : config.params;
	const data = config.data as { query?: unknown } | undefined;

	const body =
		isPlainObject(data) && isPlainObject(data!.query)
			? { ...data, query: removeFromQuery(data!.query as QueryLike) }
			: data;

	return { ...config, params, data: body };
}

function removeFromQuery(query: QueryLike): QueryLike {
	const result = { ...query };

	if ('filter' in result)
		result['filter'] = mapMaybeJson(result['filter'], (filter) => removeEmptyFilterParts(filter as Filter));
	if ('deep' in result) result['deep'] = mapMaybeJson(result['deep'], removeEmptyDeepFilterParts);

	return result;
}

/** Applies `fn` to an object, or to an object sent as a JSON string (e.g. a filter holding `_json`) */
function mapMaybeJson(value: unknown, fn: (value: Record<string, unknown>) => unknown): unknown {
	if (isPlainObject(value)) return fn(value as Record<string, unknown>);
	if (typeof value !== 'string') return value;

	try {
		const parsed = JSON.parse(value);
		return isPlainObject(parsed) ? JSON.stringify(fn(parsed)) : value;
	} catch {
		return value;
	}
}
