import { useEnv } from '@directus/env';
import { InvalidQueryError } from '@directus/errors';
import type { Aggregate, Filter, Query } from '@directus/types';
import { isImplicitRelation, parseFilterFunctionPath } from '@directus/utils';
import Joi from 'joi';
import { isPlainObject, uniq } from 'lodash-es';
import { stringify } from 'wellknown';
import { parseJsonFunction } from '../database/helpers/fn/json/parse-function.js';
import { parseJsonPath } from '../database/helpers/fn/json/parse-function.js';
import { calculateFieldDepth } from './calculate-field-depth.js';
import { extractFunctionName } from './extract-function-name.js';
import { getFieldRelationalDepth } from './get-field-relational-depth.js';
import { splitFieldPath } from './split-field-path.js';

const env = useEnv();

const querySchema = Joi.object({
	fields: Joi.array().items(Joi.string()),
	group: Joi.array().items(Joi.string()),
	sort: Joi.array().items(Joi.string()),
	filter: Joi.object({}).unknown(),
	limit:
		env.QUERY_LIMIT_MAX !== undefined && env.QUERY_LIMIT_MAX !== -1
			? Joi.number().integer().min(-1).max(env.QUERY_LIMIT_MAX) // min should be 0
			: Joi.number().integer().min(-1),
	offset: Joi.number().integer().min(0),
	page: Joi.number().integer().min(0),
	meta: Joi.array().items(Joi.string().valid('total_count', 'filter_count')),
	search: Joi.string(),
	export: Joi.string().valid('csv', 'csv_utf8', 'json', 'xml', 'yaml'),
	version: Joi.string(),
	versionRaw: Joi.boolean(),
	aggregate: Joi.object(),
	deep: Joi.object(),
	alias: Joi.object(),
	backlink: Joi.boolean(),
}).id('query');

export function validateQuery(query: Query): Query {
	const { error } = querySchema.validate(query);

	if (query.filter && Object.keys(query.filter).length > 0) {
		validateFilter(query.filter);
	}

	if (query.alias) {
		validateAlias(query.alias);
	}

	if (query.sort) {
		validateSort(query.sort);
	}

	if (query.group) {
		validateGroup(query.group);
	}

	if (query.aggregate) {
		validateAggregate(query.aggregate);
	}

	if (query.deep) {
		validateDeep(query.deep);
	}

	validateRelationalDepth(query);

	if (error) {
		throw new InvalidQueryError({ reason: error.message });
	}

	return query;
}

function validateFilter(filter: Filter) {
	for (const [key, nested] of Object.entries(filter)) {
		if (key === '_and' || key === '_or') {
			nested.forEach(validateFilter);
		} else if (key.startsWith('_')) {
			const value = nested;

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
				case '_none':
				case '_some':
					validateFilter(nested);
					break;
				case '_eq':
				case '_neq':
				case '_ieq':
				case '_nieq':
				case '_contains':
				case '_ncontains':
				case '_icontains':
				case '_nicontains':
				case '_starts_with':
				case '_nstarts_with':
				case '_istarts_with':
				case '_nistarts_with':
				case '_ends_with':
				case '_nends_with':
				case '_iends_with':
				case '_niends_with':
				case '_gt':
				case '_gte':
				case '_lt':
				case '_lte':
				default:
					validateFilterPrimitive(value, key);
					break;
			}
		} else if (isPlainObject(nested)) {
			validateFilter(nested);
		} else if (Array.isArray(nested) === false) {
			validateFilterPrimitive(nested, '_eq');
		} else {
			// @ts-ignore TODO Check which case this is supposed to cover
			validateFilter(nested);
		}
	}
}

function validateFilterPrimitive(value: any, key: string) {
	if (value === null) return true;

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

function validateList(value: any, key: string) {
	if (Array.isArray(value) === false || value.length === 0) {
		throw new InvalidQueryError({ reason: `"${key}" has to be an array of values` });
	}

	return true;
}

export function validateBoolean(value: any, key: string) {
	if (value === null || value === '') return true;

	if (typeof value !== 'boolean') {
		throw new InvalidQueryError({ reason: `"${key}" has to be a boolean` });
	}

	return true;
}

export function validateGeometry(value: any, key: string) {
	if (value === null || value === '') return true;

	try {
		stringify(value);
	} catch {
		throw new InvalidQueryError({ reason: `"${key}" has to be a valid GeoJSON object` });
	}

	return true;
}

function validateJsonFilter(value: unknown) {
	if (!isPlainObject(value)) {
		throw new InvalidQueryError({ reason: `"_json" filter value must be an object` });
	}

	for (const [path, innerFilter] of Object.entries(value as Record<string, unknown>)) {
		if (path.length === 0) {
			throw new InvalidQueryError({ reason: `"_json" path key must be a non-empty string` });
		}

		if (path === '_or' || path === '_and') {
			if (!Array.isArray(innerFilter)) {
				throw new InvalidQueryError({ reason: `"_json" logical operator "${path}" must be an array` });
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

		const nestedPathKey = Object.keys(innerFilter as object).find((k) => !k.startsWith('_'));

		if (nestedPathKey) {
			throw new InvalidQueryError({
				reason: `"_json" path "${path}" cannot contain a nested path "${nestedPathKey}"; use a single flat path like "${path}.${nestedPathKey}"`,
			});
		}

		validateFilter(innerFilter as Filter);
	}
}

function validateAlias(alias: any) {
	if (isPlainObject(alias) === false) {
		throw new InvalidQueryError({ reason: `"alias" has to be an object` });
	}

	for (const [key, value] of Object.entries(alias)) {
		if (typeof key !== 'string') {
			throw new InvalidQueryError({ reason: `"alias" key has to be a string. "${typeof key}" given` });
		}

		if (typeof value !== 'string') {
			throw new InvalidQueryError({ reason: `"alias" value has to be a string. "${typeof key}" given` });
		}

		if (key.includes('.')) {
			throw new InvalidQueryError({ reason: `"alias" key can't contain a period character \`.\`` });
		}

		if (extractFunctionName(value) === 'json') {
			// throws InvalidQueryError on invalid json() syntax
			parseJsonFunction(value);
		} else if (value.includes('.')) {
			throw new InvalidQueryError({ reason: `"alias" value can't contain a period character \`.\`` });
		}
	}
}

function validateSort(sort: string[]) {
	for (const sortField of sort) {
		const field = sortField.startsWith('-') ? sortField.slice(1) : sortField;

		if (extractFunctionName(field) === 'json') {
			// throws InvalidQueryError on invalid json() syntax
			parseJsonFunction(field);
		}
	}
}

/**
 * Groups and aggregates read the collection's own fields only, so a relational path is refused. A dot inside a json
 * path doesn't make it relational (e.g. `json(data, a.b)`).
 */
function isRelationalPath(field: string): boolean {
	return isImplicitRelation(field) || splitFieldPath(parseFilterFunctionPath(field)).length > 1;
}

function validateGroup(group: string[]) {
	for (const field of group) {
		if (isRelationalPath(field)) {
			throw new InvalidQueryError({ reason: `Can't group by relational field "${field}"` });
		}
	}
}

/** An aggregate takes the date functions, not `json()` */
function validateAggregate(aggregate: Aggregate) {
	for (const fields of Object.values(aggregate)) {
		if (!Array.isArray(fields)) continue;

		for (const field of fields) {
			if (extractFunctionName(field) === 'json') {
				throw new InvalidQueryError({ reason: `Can't aggregate json function "${field}"` });
			}

			if (isRelationalPath(field)) {
				throw new InvalidQueryError({ reason: `Can't aggregate relational field "${field}"` });
			}
		}
	}
}

/** Validates the `_group` and `_aggregate` of each nested query in a deep query */
function validateDeep(deep: Record<string, any>) {
	for (const [key, value] of Object.entries(deep)) {
		if (key === '_group' && Array.isArray(value)) validateGroup(value);
		else if (key === '_aggregate' && isPlainObject(value)) validateAggregate(value);
		else if (!key.startsWith('_') && isPlainObject(value)) validateDeep(value);
	}
}

/** The deepest relational path a query may reference, never less than 2 */
export function getMaxRelationalDepth(): number {
	const configured = Number(useEnv()['MAX_RELATIONAL_DEPTH']);
	return configured > 2 ? configured : 2;
}

function validateRelationalDepth(query: Query) {
	const maxRelationalDepth = getMaxRelationalDepth();

	// Process the fields in the same way as the read path's build (database/build-ast)
	let fields = ['*'];

	if (query.fields) {
		fields = query.fields;
	}

	/**
	 * When using aggregate functions, you can't have any other regular fields
	 * selected. This makes sure you never end up in a non-aggregate fields selection error
	 */
	if (Object.keys(query.aggregate || {}).length > 0) {
		fields = [];
	}

	/**
	 * Similarly, when grouping on a specific field, you can't have other non-aggregated fields.
	 * The group query will override the fields query
	 */
	if (query.group) {
		fields = query.group;
	}

	fields = uniq(fields);

	for (const field of fields) {
		// Resolve user-defined aliases before measuring depth so that
		// alias={"myAlias":"json(category_id.metadata, color)"} is checked
		// against the actual relational path, not just the alias key.
		const resolved = query.alias?.[field] ?? field;

		if (getFieldRelationalDepth(resolved) > maxRelationalDepth) {
			throw new InvalidQueryError({ reason: 'Max relational depth exceeded' });
		}
	}

	if (query.filter) {
		const filterRelationalDepth = calculateFieldDepth(query.filter);

		if (filterRelationalDepth > maxRelationalDepth) {
			throw new InvalidQueryError({ reason: 'Max relational depth exceeded' });
		}
	}

	if (query.sort) {
		for (const sort of query.sort) {
			const field = sort.startsWith('-') ? sort.slice(1) : sort;
			const resolved = query.alias?.[field] ?? field;

			if (getFieldRelationalDepth(resolved) > maxRelationalDepth) {
				throw new InvalidQueryError({ reason: 'Max relational depth exceeded' });
			}
		}
	}

	if (query.deep) {
		const deepRelationalDepth = calculateFieldDepth(query.deep, ['_sort']);

		if (deepRelationalDepth > maxRelationalDepth) {
			throw new InvalidQueryError({ reason: 'Max relational depth exceeded' });
		}
	}
}
