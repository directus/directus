import type { Query } from '@directus/types';
import { isEqual, uniqWith } from 'lodash-es';
import { parseJsonFunction } from '../../../../database/helpers/fn/json/parse-function.js';
import { extractFunctionName } from '../../../../utils/extract-function-name.js';
import type { FieldKey } from '../types.js';

/**
 * Converts the passed Query object into unique lists of path arrays, for example:
 *
 * ```
 * [
 * 	['author', 'age'],
 * 	['category']
 * ]
 * ```
 *
 * `readPaths` come from `filter` and `sort`, which only need read permission, `actionPaths` from `aggregate` and `group`,
 * which need permission for the action of the request.
 */
export function extractPathsFromQuery(query: Query) {
	const readPaths = [...filterPaths(query.filter)];

	for (const sortField of query.sort ?? []) {
		// `-` marks descending order, aliases resolve to their expression, e.g. `json(metadata, color)`
		const unprefixed = sortField.startsWith('-') ? sortField.slice(1) : sortField;
		const field = query.alias?.[unprefixed] ?? unprefixed;

		if (extractFunctionName(field) === 'json') {
			readPaths.push([parseJsonFunction(field).field]);
			continue;
		}

		const parts = field.split('.');

		// Sorting on an aggregate, f.e. `count.id`: its field is added from `aggregate`
		if (query.aggregate && parts[0]! in query.aggregate) continue;

		readPaths.push(parts);
	}

	const actionPaths = [
		...Object.values(query.aggregate ?? {})
			.flat()
			.filter((field) => field !== '*'),
		...(query.group ?? []),
	].map((field) => field.split('.'));

	return {
		actionPaths: uniqWith(actionPaths, isEqual),
		readPaths: uniqWith(readPaths, isEqual),
	};
}

/**
 * Field path of every condition in the filter, without operators and logical groups:
 * `{ _and: [{ author: { name: { _eq: 'Jane' } } }] }` yields `['author', 'name']`.
 */
function* filterPaths(filter: unknown, path: FieldKey[] = []): Generator<FieldKey[]> {
	// Shorthand `_eq` value, f.e. `{ author: 'Jane' }`
	if (typeof filter !== 'object' || filter === null) {
		if (path.length > 0) yield path;
		return;
	}

	for (const [key, value] of Object.entries(filter)) {
		if (Array.isArray(filter) || ['_and', '_or', '_some', '_none'].includes(key)) {
			yield* filterPaths(value, path);
		} else if (!key.startsWith('_')) {
			yield* filterPaths(value, [...path, key]);
		} else if (path.length > 0) {
			// Operators, which might contain objects themselves, f.e. `_intersects`
			yield path;
		}
	}
}
