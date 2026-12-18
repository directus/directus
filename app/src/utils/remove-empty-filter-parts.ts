import type { Filter } from '@directus/types';
import { isPlainObject } from 'lodash-es';

/**
 * Removes the parts of a filter that hold no condition, which the API refuses: empty groups (`{ _and: [] }`, as the
 * filter builder creates for a group without rules), fields without an operator, and empty `_some`/`_none`. A filter
 * with nothing left becomes `{}`.
 */
export function removeEmptyFilterParts(filter: Filter): Filter {
	return (removeEmpty(filter) ?? {}) as Filter;
}

/** Removes the empty parts of `filter._filter` at every level of a `deep` query */
export function removeEmptyDeepFilterParts(deep: Record<string, unknown>): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(deep).map(([key, value]) => {
			if (key === '_filter' && isPlainObject(value)) return [key, removeEmptyFilterParts(value as Filter)];
			if (!key.startsWith('_') && isPlainObject(value))
				return [key, removeEmptyDeepFilterParts(value as Record<string, unknown>)];

			return [key, value];
		}),
	);
}

/** The node without its empty parts, or `undefined` when nothing is left */
function removeEmpty(node: unknown): unknown {
	if (!isPlainObject(node)) return node;

	const result: Record<string, unknown> = {};

	for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
		if ((key === '_and' || key === '_or') && Array.isArray(value)) {
			const branches = value.map(removeEmpty).filter((branch) => branch !== undefined);
			if (branches.length > 0) result[key] = branches;
		} else if (key.startsWith('_') && key !== '_some' && key !== '_none') {
			result[key] = value;
		} else {
			const cleaned = removeEmpty(value);
			if (cleaned !== undefined) result[key] = cleaned;
		}
	}

	return Object.keys(result).length > 0 ? result : undefined;
}
