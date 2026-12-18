import { InvalidQueryError } from '@directus/errors';
import { isDynamicVariable } from '@directus/utils';
import { isPlainObject } from 'lodash-es';
import { stringify } from 'wellknown';
import { parseJsonPath } from '../database/helpers/fn/json/parse-function.js';

/**
 * Checks the values of a user filter as it was written: decoded and coerced, but before dynamic variables are replaced
 * and implicit operators are expanded. A dynamic variable counts as a valid value. Only the filter as a whole may be
 * `{}` (no filter); an empty group, field or sub-filter inside it is refused.
 */
export function validateFilter(filter: unknown): void {
	if (filter === null || filter === undefined) return;

	if (!isPlainObject(filter) && !Array.isArray(filter)) {
		validateFilterPrimitive(filter, '_eq');
		return;
	}

	for (const [key, nested] of Object.entries(filter as object)) {
		if (key === '_and' || key === '_or') {
			if (!Array.isArray(nested) || !nested.every((subFilter) => isPlainObject(subFilter))) {
				throw new InvalidQueryError({ reason: `"${key}" has to be an array of filters` });
			}

			if (nested.length === 0) throw new InvalidQueryError({ reason: `"${key}" can't be empty` });

			if (nested.some(isEmptyObject)) {
				throw new InvalidQueryError({ reason: `"${key}" can't hold an empty filter` });
			}

			nested.forEach(validateFilter);
		} else if (key === '_some' || key === '_none') {
			if (isEmptyObject(nested)) throw new InvalidQueryError({ reason: `"${key}" can't be empty` });

			validateFilter(nested);
		} else if (key.startsWith('_')) {
			validateOperatorValue(key, nested);
		} else {
			if (nested === null || nested === undefined) {
				throw new InvalidQueryError({ reason: `The filter for "${key}" can't be empty. Use "_null" instead` });
			}

			if (isEmptyObject(nested)) throw new InvalidQueryError({ reason: `The filter for "${key}" can't be empty` });

			validateFilter(nested);
		}
	}
}

function validateOperatorValue(key: string, value: unknown) {
	if (isDynamicVariable(value)) return;

	switch (key) {
		case '_in':
		case '_nin':
		case '_between':
		case '_nbetween':
			validateList(value, key);
			break;
		case '_null':
		case '_nnull':
		case '_empty':
		case '_nempty':
			validateBoolean(value, key);
			break;
		case '_intersects':
		case '_nintersects':
		case '_intersects_bbox':
		case '_nintersects_bbox':
			validateGeometry(value, key);
			break;
		case '_json':
			validateJsonFilter(value);
			break;
		default:
			validateFilterPrimitive(value, key);
			break;
	}
}

function validateFilterPrimitive(value: unknown, key: string) {
	if (value === null || isDynamicVariable(value)) return true;

	if (
		(typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value instanceof Date) ===
		false
	) {
		throw new InvalidQueryError({ reason: `The filter value for "${key}" has to be a string, number, or boolean` });
	}

	if (typeof value === 'number' && (Number.isNaN(value) || value > Number.MAX_SAFE_INTEGER)) {
		throw new InvalidQueryError({ reason: `The filter value for "${key}" is not a valid number` });
	}

	if (typeof value === 'string' && value.length === 0) {
		throw new InvalidQueryError({
			reason: `You can't filter for an empty string in "${key}". Use "_empty" or "_nempty" instead`,
		});
	}

	return true;
}

function validateList(value: unknown, key: string) {
	if (Array.isArray(value) === false || value.length === 0) {
		throw new InvalidQueryError({ reason: `"${key}" has to be an array of values` });
	}

	return true;
}

export function validateBoolean(value: unknown, key: string) {
	if (value === null || value === '') return true;

	if (typeof value !== 'boolean') {
		throw new InvalidQueryError({ reason: `"${key}" has to be a boolean` });
	}

	return true;
}

export function validateGeometry(value: unknown, key: string) {
	if (value === null || value === '') return true;

	try {
		stringify(value as any);
	} catch {
		throw new InvalidQueryError({ reason: `"${key}" has to be a valid GeoJSON object` });
	}

	return true;
}

function validateJsonFilter(value: unknown) {
	if (!isPlainObject(value)) {
		throw new InvalidQueryError({ reason: `"_json" filter value must be an object` });
	}

	if (isEmptyObject(value)) throw new InvalidQueryError({ reason: `"_json" filter value can't be empty` });

	for (const [path, innerFilter] of Object.entries(value as Record<string, unknown>)) {
		if (path.length === 0) {
			throw new InvalidQueryError({ reason: `"_json" path key must be a non-empty string` });
		}

		if (path === '_or' || path === '_and') {
			if (!Array.isArray(innerFilter)) {
				throw new InvalidQueryError({ reason: `"_json" logical operator "${path}" must be an array` });
			}

			if (innerFilter.length === 0) {
				throw new InvalidQueryError({ reason: `"_json" logical operator "${path}" can't be empty` });
			}

			for (const subFilter of innerFilter) {
				validateJsonFilter(subFilter);
			}

			continue;
		}

		// Throws for invalid or unsupported json paths
		parseJsonPath(path);

		if (!isPlainObject(innerFilter)) {
			throw new InvalidQueryError({ reason: `"_json" inner filter for path "${path}" must be an object` });
		}

		if (isEmptyObject(innerFilter)) {
			throw new InvalidQueryError({ reason: `"_json" inner filter for path "${path}" can't be empty` });
		}

		const nestedPathKey = Object.keys(innerFilter as object).find((k) => !k.startsWith('_'));

		if (nestedPathKey) {
			throw new InvalidQueryError({
				reason: `"_json" path "${path}" cannot contain a nested path "${nestedPathKey}"; use a single flat path like "${path}.${nestedPathKey}"`,
			});
		}

		validateFilter(innerFilter);
	}
}

function isEmptyObject(value: unknown): boolean {
	return isPlainObject(value) && Object.keys(value as object).length === 0;
}
