import { useEnv } from '@directus/env';
import { InvalidQueryError } from '@directus/errors';
import type { Accountability, Aggregate, Query, SchemaOverview } from '@directus/types';
import { parseFilter, parseJSON } from '@directus/utils';
import { flatten, isPlainObject } from 'lodash-es';
import getDatabase from '../database/index.js';
import { useLogger } from '../logger/index.js';
import { fetchPolicies } from '../permissions/lib/fetch-policies.js';
import { contextHasDynamicVariables } from '../permissions/modules/process-ast/utils/context-has-dynamic-variables.js';
import type { Context } from '../permissions/types.js';
import {
	collectDynamicVariableContext,
	createDynamicVariableContext,
} from '../permissions/utils/extract-required-dynamic-variable-context.js';
import { fetchDynamicVariableData } from '../permissions/utils/fetch-dynamic-variable-data.js';
import {
	VERSION_FIELD,
	VERSION_REFERENCE_PREFIX,
	VERSION_SYSTEM_FIELDS,
} from '../services/version-tables/constants.js';
import { Meta } from '../types/index.js';
import { getFieldRelationalDepth } from './get-field-relational-depth.js';
import { getQueryLimits, type QueryLimits } from './query-limits.js';
import { splitFields } from './split-fields.js';
import { getMaxRelationalDepth } from './validate-query.js';

/**
 * Sanitize the query parameters and parse them where necessary.
 */
export async function sanitizeQuery(
	rawQuery: Record<string, any>,
	schema: SchemaOverview,
	accountability?: Accountability | null,
	limits: QueryLimits = getQueryLimits(),
	/** Whether the query is nested in the `deep` of a versioned read */
	versioned = false,
): Promise<Query> {
	const env = useEnv();

	const query: Query = {};

	const maxLimit = env.QUERY_LIMIT_MAX;
	const hasMaxLimit = maxLimit !== undefined && Number.isFinite(maxLimit) && maxLimit >= 0;

	if (rawQuery['limit'] !== undefined) {
		const limit = sanitizeLimit(rawQuery['limit']);

		if (typeof limit === 'number') {
			query.limit = limit === -1 && hasMaxLimit ? maxLimit : limit;
		}
	} else if (hasMaxLimit) {
		query.limit = Math.min(env.QUERY_LIMIT_DEFAULT, maxLimit);
	}

	if (rawQuery['fields']) {
		query.fields = sanitizeFields(rawQuery['fields']);
	}

	if (rawQuery['groupBy']) {
		const group = sanitizeGroup(rawQuery['groupBy']);
		if (group) query.group = group;
	}

	if (rawQuery['aggregate']) {
		query.aggregate = sanitizeAggregate(rawQuery['aggregate']);
	}

	if (rawQuery['sort']) {
		query.sort = sanitizeSort(rawQuery['sort']);
	}

	if (rawQuery['filter']) {
		query.filter = await sanitizeFilter(rawQuery['filter'], schema, accountability || null, limits);
	}

	if (rawQuery['offset'] !== undefined) {
		query.offset = sanitizeOffset(rawQuery['offset']);
	}

	if (rawQuery['page']) {
		query.page = sanitizePage(rawQuery['page']);
	}

	if (rawQuery['meta']) {
		(query as any).meta = sanitizeMeta(rawQuery['meta']);
	}

	if (rawQuery['search'] && typeof rawQuery['search'] === 'string') {
		const trimmed = rawQuery['search'].trim();
		if (trimmed) query.search = trimmed;
		else query.search = rawQuery['search'];
	}

	if ('version' in rawQuery) {
		query.version = sanitizeVersion(rawQuery['version']);
	}

	if (rawQuery['export']) {
		query.export = rawQuery['export'] as 'json' | 'csv';
	}

	if (rawQuery['deep'] as Record<string, any>) {
		if (!query.deep) query.deep = {};

		query.deep = await sanitizeDeep(
			rawQuery['deep'],
			schema,
			accountability,
			limits,
			versioned || query.version === true,
		);
	}

	if (rawQuery['alias']) {
		query.alias = sanitizeAlias(rawQuery['alias'], versioned || query.version === true);
	}

	if ('backlink' in rawQuery) {
		query.backlink = sanitizeBacklink(rawQuery['backlink']);
	}

	return query;
}

function sanitizeFields(rawFields: any) {
	if (!rawFields) return null;

	let fields: string[];

	if (typeof rawFields === 'string') {
		fields = splitFields(rawFields);
	} else if (Array.isArray(rawFields)) {
		fields = rawFields as string[];
	} else {
		throw new InvalidQueryError({ reason: '"fields" must be a string or array' });
	}

	// Case where array item includes CSV (fe fields[]=id,name):
	fields = flatten(fields.map((field) => (field.includes(',') ? splitFields(field) : field)));

	fields = fields.map((field) => field.trim());

	return fields;
}

function sanitizeGroup(rawGroup: any) {
	const group = sanitizeFields(rawGroup)?.filter((field) => field !== '');

	return group?.length ? group : null;
}

function sanitizeSort(rawSort: any) {
	let fields: string[] = [];

	if (typeof rawSort === 'string') fields = splitFields(rawSort);
	else if (Array.isArray(rawSort)) fields = rawSort as string[];

	fields = fields.map((field) => field.trim());

	return fields;
}

function sanitizeAggregate(rawAggregate: any): Aggregate {
	const logger = useLogger();

	let aggregate: Aggregate = rawAggregate;

	if (typeof rawAggregate === 'string') {
		try {
			aggregate = parseJSON(rawAggregate);
		} catch {
			logger.warn('Invalid value passed for aggregate query parameter.');
		}
	}

	for (const [operation, fields] of Object.entries(aggregate)) {
		// countAll is only exposed through GraphQL, which builds its aggregate after sanitizing
		if (operation === 'countAll') {
			throw new InvalidQueryError({ reason: '"countAll" aggregate is only supported in GraphQL' });
		}

		if (typeof fields === 'string') aggregate[operation as keyof Aggregate] = (fields as string).split(',');
		else if (Array.isArray(fields)) aggregate[operation as keyof Aggregate] = fields as string[];
	}

	return aggregate as Aggregate;
}

async function sanitizeFilter(
	rawFilter: any,
	schema: SchemaOverview,
	accountability: Accountability | null,
	limits: QueryLimits,
) {
	let filters = rawFilter;

	if (typeof filters === 'string') {
		try {
			filters = parseJSON(filters);
		} catch {
			throw new InvalidQueryError({ reason: 'Invalid JSON for filter object' });
		}
	}

	const dynamicVariableContext = createDynamicVariableContext();

	// Ahead of the try/catch below, so the specific reason survives instead of being collapsed
	// into the generic "Invalid filter object". The dynamic variable context comes along for the
	// ride, since this pass already visits every value the filter holds.
	limits.chargeFilterNodes(filters, (value) => collectDynamicVariableContext(value, dynamicVariableContext));

	// These paths are fetched as the fields of an internal read, which `validateQuery` never sees
	const maxRelationalDepth = getMaxRelationalDepth();

	for (const paths of Object.values(dynamicVariableContext)) {
		for (const path of paths) {
			if (getFieldRelationalDepth(path) > maxRelationalDepth) {
				throw new InvalidQueryError({ reason: 'Max relational depth exceeded' });
			}
		}
	}

	try {
		let filterContext;

		if (accountability && contextHasDynamicVariables(dynamicVariableContext)) {
			const context: Context = {
				schema,
				knex: getDatabase(),
			};

			const policies = await fetchPolicies(accountability, context);

			context.accountability = accountability;

			filterContext = await fetchDynamicVariableData(
				{
					dynamicVariableContext,
					accountability,
					policies,
				},
				context,
			);
		}

		return parseFilter(filters, accountability, filterContext);
	} catch {
		throw new InvalidQueryError({ reason: 'Invalid filter object' });
	}
}

function sanitizeLimit(rawLimit: any) {
	if (rawLimit === undefined || rawLimit === null) return null;
	return Number(rawLimit);
}

function sanitizeOffset(rawOffset: any) {
	return Number(rawOffset);
}

function sanitizePage(rawPage: any) {
	return Number(rawPage);
}

function sanitizeMeta(rawMeta: any) {
	if (rawMeta === '*') {
		return Object.values(Meta);
	}

	if (rawMeta.includes(',')) {
		return rawMeta.split(',');
	}

	if (Array.isArray(rawMeta)) {
		return rawMeta;
	}

	return [rawMeta];
}

function sanitizeVersion(rawVersion: unknown) {
	if (rawVersion === true || rawVersion === 'true' || rawVersion === '') return true;
	if (rawVersion === false || rawVersion === 'false') return false;

	throw new InvalidQueryError({ reason: '"version" has to be a boolean' });
}

function sanitizeBacklink(rawBacklink: unknown) {
	return rawBacklink !== false && rawBacklink !== 'false';
}

async function sanitizeDeep(
	deep: Record<string, any>,
	schema: SchemaOverview,
	accountability: Accountability | null | undefined,
	limits: QueryLimits,
	versioned: boolean,
) {
	const logger = useLogger();

	if (typeof deep === 'string') {
		try {
			deep = parseJSON(deep);
		} catch {
			logger.warn('Invalid value passed for deep query parameter.');
		}
	}

	return parse(deep);

	async function parse(level: Record<string, any>, isRoot = true): Promise<Record<string, any>> {
		const node: Record<string, any> = Object.create(null);
		const subQuery: Record<string, any> = {};

		for (const [key, value] of Object.entries(level)) {
			if (!key) break;

			limits.chargeNode('deep');

			if (key.startsWith('_')) {
				// Collect all sub query parameters without the leading underscore
				subQuery[key.substring(1)] = value;
			} else if (isPlainObject(value)) {
				const child = await limits.withDeepLevel(() => parse(value, false));

				// Only attach relations that actually contributed something, matching the previous
				// behavior where empty branches never appeared in the result.
				if (Object.keys(child).length > 0) {
					node[key] = child;
				}
			}
		}

		// Sub query parameters only apply to a nested relation, not to the top-level deep object.
		if (!isRoot && Object.keys(subQuery).length > 0) {
			// Same limits object, so a nested `_filter` draws from what is left
			const parsedSubQuery = await sanitizeQuery(subQuery, schema, accountability, limits, versioned);

			for (const [parsedKey, parsedValue] of Object.entries(parsedSubQuery)) {
				node[`_${parsedKey}`] = parsedValue;
			}
		}

		return node;
	}
}

export function sanitizeAlias(rawAlias: any, versioned = false) {
	const logger = useLogger();

	let alias: Record<string, string> = rawAlias;

	if (typeof rawAlias === 'string') {
		try {
			alias = parseJSON(rawAlias);
		} catch {
			logger.warn('Invalid value passed for alias query parameter.');
		}
	}

	// Aliases of a versioned read can't replace the columns its combined rows are linked and formatted by
	if (versioned) {
		for (const key of Object.keys(alias ?? {})) {
			if (
				[VERSION_FIELD, ...Object.values(VERSION_SYSTEM_FIELDS)].includes(key) ||
				key.startsWith(VERSION_REFERENCE_PREFIX)
			) {
				throw new InvalidQueryError({ reason: `"${key}" can't be used as an alias when reading versions` });
			}
		}
	}

	return alias;
}
