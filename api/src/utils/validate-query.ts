import { useEnv } from '@directus/env';
import { InvalidQueryError } from '@directus/errors';
import type { Aggregate, Query } from '@directus/types';
import { isImplicitRelation, parseFilterFunctionPath } from '@directus/utils';
import Joi from 'joi';
import { isPlainObject, uniq } from 'lodash-es';
import { parseJsonFunction } from '../database/helpers/fn/json/parse-function.js';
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
