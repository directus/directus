import { InvalidQueryError } from '@directus/errors';
import type { Filter, SchemaOverview } from '@directus/types';
import { getRelationInfo, toArray } from '@directus/utils';
import { isPlainObject, mapKeys } from 'lodash-es';
import type { VersioningHelper } from '../database/helpers/versioning/types.js';
import { VERSION_FIELD, VERSION_SYSTEM_FIELDS } from '../services/version-tables/constants.js';
import { parseFilterKey } from '../utils/parse-filter-key.js';
import { assertSystemColumn, type SystemKey } from './fields.js';

export type FilterLevel = {
	schema: SchemaOverview;
	versioning: VersioningHelper;
	/** Collection the filter applies to, which is a union collection, a shadow table or a live collection */
	collection: string;
	/**
	 * Whether the rows have system columns, otherwise they're live items and match the system fields of their published
	 * version
	 */
	hasSystemFields: boolean;
	/** Whether m2o relations can reference versions of related items */
	references: boolean;
	/** Shadow table the fields of the filtered rows are read from, if any */
	shadow: string | null;
	/** Shadow tables the filter reads from, with the fields it reads from them */
	shadows: Map<string, Set<string>>;
};

/**
 * Fields read from a shadow table, which adds the table to the ones read
 */
export function shadowFields(shadows: FilterLevel['shadows'], shadow: string): Set<string> {
	let fields = shadows.get(shadow);

	if (!fields) {
		fields = new Set();
		shadows.set(shadow, fields);
	}

	return fields;
}

/**
 * Map version system fields in the filter to the system columns. An m2o relation to a versioned collection matches either
 * the linked live item or the referenced version, so nested filters (including version system fields) apply to both.
 */
export function rewriteFilter(filter: Filter, level: FilterLevel): Filter {
	const result: Record<string, unknown> = {};
	const conditions: Filter[] = [];

	for (const [key, value] of Object.entries(filter)) {
		if ((key === '_and' || key === '_or') && Array.isArray(value)) {
			result[key] = value.map((nested) => rewriteFilter(nested, level));
		} else if (key === '_some' || key === '_none') {
			result[key] = rewriteFilter(value as Filter, level);
		} else if (key === VERSION_FIELD) {
			if (level.hasSystemFields) {
				Object.assign(
					result,
					mapKeys(value ?? {}, (_, systemKey) => {
						assertSystemColumn(systemKey);
						return VERSION_SYSTEM_FIELDS[systemKey];
					}),
				);
			} else {
				conditions.push(...rewriteLiveSystemFilter(value as Record<string, Record<string, unknown>>, level));
			}
		} else {
			if (level.shadow) shadowFields(level.shadows, level.shadow).add(parseFilterKey(key.split(':')[0]!).fieldName);

			const rewritten = rewriteField(key, value, level);

			if ('_and' in rewritten || '_or' in rewritten) conditions.push(rewritten);
			else Object.assign(result, rewritten);
		}
	}

	if (conditions.length === 0) return result as Filter;
	if (Object.keys(result).length > 0) conditions.unshift(result as Filter);

	return { _and: conditions } as Filter;
}

/**
 * Conditions on the version system fields of live items read from the live table, like related items. Live items are
 * always `published`. The other system fields of live items of versioned collections are the ones of their published
 * version, joined through `directus_version` (see `isPublishedVersionRelation`). Collections that aren't versioned have
 * no system columns, so only `type` can be filtered on.
 */
function rewriteLiveSystemFilter(filter: Record<string, Record<string, unknown>>, level: FilterLevel): Filter[] {
	// Never matches, as an empty `_in` compiles to `1 = 0`. A `_null` check on the primary key would still match
	// rows without a related item, as relations are left joined
	const never = { [level.schema.collections[level.collection]!.primary]: { _in: [] } } as Filter;
	const shadow = level.schema.versioning?.[level.collection]?.shadow?.collection;
	const { type, ...columns } = filter ?? {};

	const keys = Object.keys(columns);
	keys.forEach(assertSystemColumn);

	if (!shadow && keys.length > 0) {
		throw new InvalidQueryError({
			reason: `Only "${VERSION_FIELD}.type" can be filtered on for "${level.collection}", which isn't versioned`,
		});
	}

	if (type && !matchesPublishedType(type)) return [never];

	if (!shadow) return [];

	shadowFields(level.shadows, shadow);

	// One condition per column, as the filter engine only follows the first key below a relation
	return Object.entries(columns).map(
		([key, condition]) => ({ [VERSION_FIELD]: { [VERSION_SYSTEM_FIELDS[key as SystemKey]]: condition } }) as Filter,
	);
}

/**
 * Rewrite the filter on a single field. Filters on m2o and a2o relations match either the linked live item or the
 * referenced version. An a2o filter is scoped to a related collection, `item:articles`, and follows versions through the
 * column with the references for that collection only.
 */
function rewriteField(key: string, value: unknown, level: FilterLevel): Filter {
	const unchanged = { [key]: value } as Filter;

	if (!isPlainObject(value) || key.startsWith('_') || isFieldCondition(value as Record<string, unknown>)) {
		return unchanged;
	}

	const [field, collection] = key.split(':') as [string, string | undefined];

	const { relation, relationType, oppositeCollection } = getRelationInfo(
		level.schema.relations,
		level.collection,
		field,
	);

	const rewriteAt = (target: string, versioned: boolean) =>
		rewriteFilter(value as Filter, {
			...level,
			collection: target,
			hasSystemFields: versioned,
			references: versioned,
			shadow: versioned ? target : null,
		});

	let live: Filter;
	let referenceField: string;

	if (collection) {
		if (relationType !== 'a2o' || !relation?.meta?.one_allowed_collections?.includes(collection)) return unchanged;

		const nested = rewriteAt(collection, false);

		// A filter left without conditions still requires the related item of that collection to exist
		live =
			Object.keys(nested).length > 0
				? nestFilter(key, nested)
				: ({
						_and: [{ [field]: { _nnull: true } }, { [relation.meta.one_collection_field!]: { _eq: collection } }],
					} as Filter);

		referenceField = level.versioning.getA2OVersionReferenceField(field, collection);
	} else if (oppositeCollection && relationType === 'o2m') {
		const nested = rewriteAt(oppositeCollection, false);

		return Object.keys(nested).length > 0 ? nestFilter(key, nested) : ({ [key]: nested } as Filter);
	} else if (oppositeCollection && relationType === 'm2o') {
		live = nestOrExists(key, rewriteAt(oppositeCollection, false));
		referenceField = level.versioning.getVersionReferenceField(key);
	} else {
		return unchanged;
	}

	const shadow = level.references
		? getRelationInfo(level.schema.relations, level.collection, referenceField).oppositeCollection
		: null;

	if (!shadow) return live;

	shadowFields(level.shadows, shadow);

	const version = nestOrExists(referenceField, rewriteAt(shadow, true));

	return { _or: [live, { _and: [{ [field]: { _null: true } }, version] }] } as Filter;
}

/** Nest a filter under an m2o field. A filter left without conditions still requires the related item to exist */
export function nestOrExists(field: string, filter: Filter): Filter {
	return Object.keys(filter).length > 0 ? nestFilter(field, filter) : ({ [field]: { _nnull: true } } as Filter);
}

/**
 * Nest a filter on the related item under an m2o field. The filter engine only follows the first key of a nested
 * filter and doesn't support logical operators below a relation, so those are moved above the field instead, which
 * is equivalent for m2o relations: `{ author: { _and: [a, b] } }` becomes `{ _and: [{ author: a }, { author: b }] }`.
 */
export function nestFilter(field: string, filter: Filter): Filter {
	const parts = Object.entries(filter).map(([key, value]): Filter => {
		if ((key === '_and' || key === '_or') && Array.isArray(value)) {
			return { [key]: value.map((nested: Filter) => nestFilter(field, nested)) } as Filter;
		}

		return { [field]: { [key]: value } } as Filter;
	});

	return parts.length === 1 ? parts[0]! : ({ _and: parts } as Filter);
}

/**
 * Operators directly on a field, like `author: { _null: true }`, as opposed to a filter on the related item
 */
export function isFieldCondition(value: Record<string, unknown>) {
	return Object.keys(value).every((key) => key.startsWith('_') && !['_and', '_or', '_some', '_none'].includes(key));
}

/**
 * Whether a condition on `directus_version.type` matches live items, which are always `published`
 */
function matchesPublishedType(condition: Record<string, unknown>) {
	return Object.entries(condition ?? {}).every(([operator, argument]) => {
		switch (operator) {
			case '_eq':
				return argument === 'published';
			case '_neq':
				return argument !== 'published';
			case '_in':
				return toArray(argument as unknown).includes('published');
			case '_nin':
				return !toArray(argument as unknown).includes('published');
			default:
				throw new InvalidQueryError({
					reason: `Operator "${operator}" isn't supported on "${VERSION_FIELD}.type" of live items`,
				});
		}
	});
}
