import { InvalidQueryError } from '@directus/errors';
import type { Filter, SchemaOverview } from '@directus/types';
import { getRelationInfo, isImplicitRelation, toArray } from '@directus/utils';
import { isPlainObject, mapKeys } from 'lodash-es';
import type { VersioningHelper } from '../database/helpers/versioning/types.js';
import type { ActionRules } from '../permissions/types.js';
import { VERSION_FIELD, VERSION_SYSTEM_FIELDS } from '../services/version-tables/constants.js';
import { parseFilterKey } from '../utils/parse-filter-key.js';
import { assertSystemColumn, type SystemKey } from './fields.js';
import { getA2ORelatedCollection } from './schema.js';

export type FilterContext = {
	schema: SchemaOverview;
	versioning: VersioningHelper;
	/** Read rules the conditions on fields are limited by, see `restrictToGrantedRows`. Full access when missing */
	rules?: ActionRules | null;
};

export type FilterOptions = {
	/** Collection the filter applies to, which is a union collection, a shadow table or a live collection */
	collection: string;
	/**
	 * Whether the rows have system columns, otherwise they're live items and match the system fields of their published
	 * version
	 */
	hasSystemFields: boolean;
	/** Whether m2o relations can reference versions of related items */
	references: boolean;
};

/**
 * Map version system fields in the filter to the system columns. An m2o relation to a versioned collection matches either
 * the linked live item or the referenced version, so nested filters (including version system fields) apply to both.
 */
export function rewriteFilter(filter: Filter, options: FilterOptions, context: FilterContext): Filter {
	const result: Record<string, unknown> = {};
	const conditions: Filter[] = [];

	for (const [key, value] of Object.entries(filter)) {
		if ((key === '_and' || key === '_or') && Array.isArray(value)) {
			result[key] = value.map((nested) => rewriteFilter(nested, options, context));
		} else if (key === '_some' || key === '_none') {
			result[key] = rewriteFilter(value as Filter, options, context);
		} else if (key === VERSION_FIELD) {
			if (options.hasSystemFields) {
				Object.assign(
					result,
					mapKeys(value ?? {}, (_, systemKey) => {
						assertSystemColumn(systemKey);
						return VERSION_SYSTEM_FIELDS[systemKey];
					}),
				);
			} else {
				conditions.push(...rewriteLiveSystemFilter(value as Record<string, Record<string, unknown>>, options, context));
			}
		} else {
			const rewritten = restrictToGrantedRows(key, rewriteField(key, value, options, context), options, context);

			if ('_and' in rewritten || '_or' in rewritten) conditions.push(rewritten);
			else Object.assign(result, rewritten);
		}
	}

	if (conditions.length === 0) return result as Filter;
	if (Object.keys(result).length > 0) conditions.unshift(result as Filter);

	return { _and: conditions } as Filter;
}

/**
 * Limit the condition on a field to the rows whose rules grant reading the field. `validateAst` allows filtering on a
 * field that either the live collection or its shadow table grants, but filters use the columns as they are, so the
 * condition only matches the rows of the side that grants it: live items and `published` versions with the rules of
 * the live collection, other versions with the ones of the shadow table.
 */
function restrictToGrantedRows(key: string, filter: Filter, options: FilterOptions, context: FilterContext): Filter {
	const { rules, schema } = context;

	// `$FOLLOW` isn't a field, it only requires access to the related collection
	if (!rules || isImplicitRelation(key)) return filter;

	const { fieldName } = parseFilterKey(key.split(':')[0]!);
	const { live, shadow } = getRowCollections(schema, options.collection);

	const grants = (collection: string | null) =>
		collection !== null &&
		(rules.get(collection) ?? []).some((rule) => rule.fields.has('*') || rule.fields.has(fieldName));

	const liveGranted = grants(live);
	const versionsGranted = options.hasSystemFields && grants(shadow);

	if (liveGranted && (versionsGranted || !options.hasSystemFields)) return filter;

	if (!liveGranted && !versionsGranted) return never(schema, options.collection);

	return {
		_and: [filter, { [VERSION_SYSTEM_FIELDS.type]: { [liveGranted ? '_eq' : '_neq']: 'published' } }],
	} as Filter;
}

/**
 * Collections whose rules apply to the rows of a union collection, shadow table or live collection: the live
 * collection for live items and `published` versions, its shadow table for the other versions
 */
function getRowCollections(schema: SchemaOverview, collection: string): { live: string; shadow: string | null } {
	for (const [live, versioning] of Object.entries(schema.versioning ?? {})) {
		const shadow = versioning.shadow?.collection ?? null;

		if (versioning.union.collection === collection || shadow === collection) return { live, shadow };
	}

	return { live: collection, shadow: null };
}

/**
 * A condition that never matches, as an empty `_in` compiles to `1 = 0`. A `_null` check on the primary key would still
 * match rows without a related item, as relations are left joined
 */
function never(schema: SchemaOverview, collection: string): Filter {
	return { [schema.collections[collection]!.primary]: { _in: [] } } as Filter;
}

/**
 * Conditions on the version system fields of live items read from the live table, like related items. Live items are
 * always `published`. The other system fields of live items of versioned collections are the ones of their published
 * version, joined through `directus_version` (see `isPublishedVersionRelation`). Collections that aren't versioned have
 * no system columns, so only `type` can be filtered on.
 */
function rewriteLiveSystemFilter(
	filter: Record<string, Record<string, unknown>>,
	{ collection }: FilterOptions,
	{ schema }: FilterContext,
): Filter[] {
	const shadow = schema.versioning?.[collection]?.shadow?.collection;
	const { type, ...columns } = filter ?? {};

	const keys = Object.keys(columns);
	keys.forEach(assertSystemColumn);

	if (!shadow && keys.length > 0) {
		throw new InvalidQueryError({
			reason: `Only "${VERSION_FIELD}.type" can be filtered on for "${collection}", which isn't versioned`,
		});
	}

	if (type && !matchesPublishedType(type)) return [never(schema, collection)];

	if (!shadow) return [];

	// One condition per column, as the filter engine only follows the first key below a relation
	return Object.entries(columns).map(
		([key, condition]) => ({ [VERSION_FIELD]: { [VERSION_SYSTEM_FIELDS[key as SystemKey]]: condition } }) as Filter,
	);
}

/**
 * Rewrite the filter on a single field. Filters on m2o and a2o relations match either the linked live item or the
 * referenced version. An a2o filter is scoped to a related collection, `item:articles`, and so is its version reference,
 * `version_ref_item:articles`.
 */
function rewriteField(key: string, value: unknown, options: FilterOptions, context: FilterContext): Filter {
	const unchanged = { [key]: value } as Filter;

	if (!isPlainObject(value) || key.startsWith('_') || isFieldCondition(value as Record<string, unknown>)) {
		return unchanged;
	}

	const [field, collection] = key.split(':') as [string, string | undefined];

	const { relation, relationType, oppositeCollection } = getRelationInfo(
		context.schema.relations,
		options.collection,
		field,
	);

	const rewriteAt = (target: string, versioned: boolean) =>
		rewriteFilter(value as Filter, { collection: target, hasSystemFields: versioned, references: versioned }, context);

	let live: Filter;
	let version: Filter | null = null;
	const referenceField = context.versioning.getVersionReferenceField(field);

	const reference = options.references
		? getRelationInfo(context.schema.relations, options.collection, referenceField)
		: null;

	if (collection) {
		if (relationType !== 'a2o' || !relation?.meta?.one_allowed_collections?.includes(collection)) return unchanged;

		const collectionField = relation.meta.one_collection_field!;

		live = nestA2O(field, collectionField, collection, rewriteAt(collection, false));

		// The version reference is scoped by the same collection field, see `getA2ORelatedCollection`
		if (reference?.relationType === 'a2o' && reference.relation!.meta?.one_allowed_collections?.includes(collection)) {
			const shadow = getA2ORelatedCollection(context.schema, reference.relation!, collection);
			version = nestA2O(referenceField, collectionField, collection, rewriteAt(shadow, true));
		}
	} else if (oppositeCollection && relationType === 'o2m') {
		const nested = rewriteAt(oppositeCollection, false);

		return Object.keys(nested).length > 0 ? nestFilter(key, nested) : ({ [key]: nested } as Filter);
	} else if (oppositeCollection && relationType === 'm2o') {
		live = nestOrExists(key, rewriteAt(oppositeCollection, false));

		if (reference?.oppositeCollection) {
			version = nestOrExists(referenceField, rewriteAt(reference.oppositeCollection, true));
		}
	} else {
		return unchanged;
	}

	if (!version) return live;

	return { _or: [live, { _and: [{ [field]: { _null: true } }, version] }] } as Filter;
}

/**
 * Nest a filter under an a2o field scoped to the related collection, `<field>:<collection>`. A filter left without
 * conditions still requires a related item of that collection.
 */
function nestA2O(field: string, collectionField: string, collection: string, filter: Filter): Filter {
	if (Object.keys(filter).length > 0) return nestFilter(`${field}:${collection}`, filter);

	return { _and: [{ [field]: { _nnull: true } }, { [collectionField]: { _eq: collection } }] } as Filter;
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
