import type { CollectionVersioning, Filter, Item, Relation, SchemaOverview } from '@directus/types';
import { mergeFilters, toArray } from '@directus/utils';
import type { Knex } from 'knex';
import { isNil, isPlainObject, mapKeys, uniq } from 'lodash-es';
import { getHelpers } from '../database/helpers/index.js';
import type { ActionRules } from '../permissions/types.js';
import { getUnaliasedFieldKey } from '../permissions/utils/get-unaliased-field-key.js';
import { SYSTEM_COLUMNS, VERSION_FIELD, VERSION_SYSTEM_FIELDS } from '../services/version-tables/constants.js';
import type { A2MNode, FieldNode, M2ONode, O2MNode, ReadLevel } from '../types/ast.js';
import { isVersionFieldPath } from './fields.js';
import { rewriteVersionedQuery } from './query.js';
import { findUnionCollection, getRowKeyColumns } from './schema.js';
import { getUnionSource } from './source.js';

/** Version system field keys by their column in the shadow table */
const SYSTEM_FIELD_KEYS = new Map<string, string>(
	Object.entries(VERSION_SYSTEM_FIELDS).map(([key, column]) => [column, key]),
);

/**
 * Switch a versioned level to reading the combined rows of its collection: the union collection with its source, the
 * query rewritten for the combined rows, the relations of the nested nodes pointing at the union collection, and the
 * live primary key and system columns selected. Returns the versioning of the collection.
 */
export function applyVersionedRead(
	level: ReadLevel,
	schema: SchemaOverview,
	knex: Knex,
	rules: ActionRules | null,
): CollectionVersioning {
	const collectionVersioning = schema.versioning![level.collection]!;
	const collection = collectionVersioning.union.collection;
	const { primary } = schema.collections[level.collection]!;

	const query = rewriteVersionedQuery(level.collection, level.query, { knex, schema, rules });

	const isAggregate = Boolean(query.group || Object.keys(query.aggregate ?? {}).length > 0);

	// The primary key repeats on the versions of an item, so the row key breaks ties to keep pagination stable
	if (!isAggregate) {
		const sortFields = new Set(query.sort?.map((sort) => (sort.startsWith('-') ? sort.slice(1) : sort)));
		const rowKeyColumns = getRowKeyColumns(schema, collection);

		query.sort = [...(query.sort ?? []), ...rowKeyColumns.filter((column) => !sortFields.has(column))];
	}

	const children = level.children.map((child) => {
		if (child.type === 'm2o' || child.type === 'a2o') {
			return { ...child, relation: { ...child.relation, collection } };
		}

		if (child.type === 'o2m') return { ...child, relation: { ...child.relation, related_collection: collection } };

		return child;
	});

	// The live primary key and system columns link the rows to the nested nodes and their parent
	const selected = new Set<string>();

	if (isAggregate) {
		for (const field of query.group ?? []) {
			if (SYSTEM_COLUMNS.includes(field)) selected.add(field);
		}
	} else {
		for (const field of [primary, ...SYSTEM_COLUMNS, ...collectionVersioning.referenceFields]) selected.add(field);
	}

	for (const child of children) {
		if (child.type === 'field') selected.delete(child.fieldKey);
	}

	// A version reference reveals the relation of its m2o or a2o field, so it is read with the same access cases
	const { versioning } = getHelpers(knex);
	const referenceCases = new Map<string, number[]>();

	for (const child of children) {
		if (child.type !== 'field' && child.type !== 'm2o' && child.type !== 'a2o') continue;

		const reference = versioning.getVersionReferenceField(getUnaliasedFieldKey(child));

		if (!referenceCases.has(reference)) referenceCases.set(reference, child.whenCase);
	}

	level.query = query;

	level.children = [
		...children,
		...[...selected].map(
			(field): FieldNode => ({
				type: 'field',
				name: field,
				fieldKey: field,
				whenCase: referenceCases.get(field) ?? [],
				alias: false,
			}),
		),
	];

	level.source = getUnionSource(knex, schema, level.collection, level);
	level.collection = collection;

	return collectionVersioning;
}

/**
 * Move the system columns of the rows of a versioned level under `directus_version`, and rename aggregated ones to
 * their `directus_version.<key>` name. m2o relations that reference a version instead of a live item, and aren't read
 * as nested node, are set to `{ directus_version: id }`.
 */
export function formatVersionedLevel(
	items: Item | Item[],
	level: ReadLevel,
	collectionVersioning: CollectionVersioning,
	knex: Knex,
): Item | Item[] {
	const { versioning } = getHelpers(knex);
	const aggregates = Object.keys(level.query.aggregate ?? {});
	const isArray = Array.isArray(items);
	items = toArray(items);

	const references = level.children.flatMap((child) => {
		if (child.type !== 'field') return [];

		const reference = versioning.getVersionReferenceField(child.name);

		return collectionVersioning.referenceFields.includes(reference) ? [{ fieldKey: child.fieldKey, reference }] : [];
	});

	const renameSystemColumn = (column: string) => {
		const key = SYSTEM_FIELD_KEYS.get(column);
		return key ? `${VERSION_FIELD}.${key}` : column;
	};

	items = items.map((row: Item) => {
		const result: Item = {};
		const system: Item = {};

		for (const [field, value] of Object.entries(row)) {
			const key = SYSTEM_FIELD_KEYS.get(field);

			if (key) {
				system[key] = value ?? null;
			} else if (aggregates.includes(field) && isPlainObject(value)) {
				result[field] = mapKeys(value, (_, column) => renameSystemColumn(column));
			} else {
				result[field] = value;
			}
		}

		for (const { fieldKey, reference } of references) {
			if (isNil(result[fieldKey]) && !isNil(result[reference])) {
				result[fieldKey] = { [VERSION_FIELD]: result[reference] };
			}
		}

		if (Object.keys(system).length > 0) {
			result[VERSION_FIELD] = isPlainObject(result[VERSION_FIELD]) ? { ...result[VERSION_FIELD], ...system } : system;
		}

		return result;
	});

	return isArray ? items : items.at(0);
}

/**
 * Whether the formatted row is a live item, rows of collections that aren't read with versions always are
 */
export function isLiveRow(row: Item) {
	const type = row[VERSION_FIELD]?.type;

	return type === undefined || type === 'published';
}

/** Version id of a formatted row */
function getVersionId(row: Item) {
	return row[VERSION_FIELD]?.id;
}

/**
 * Column next to the relation field that links to a version instead of a live item, e.g. `version_ref_author`. It is on
 * the parent rows for m2o and a2o relations and on the related rows for o2m relations, the collection of the relation
 * either way. That collection is the union collection once the parent level was read with its versions.
 */
function getVersionReference(relation: Relation, schema: SchemaOverview): string | null {
	const versioning = schema.versioning?.[relation.collection] ?? findUnionCollection(schema, relation.collection)?.[1];

	return versioning?.references[relation.field] ?? null;
}

/**
 * Limit a versioned m2o or o2m node to the rows related to the parent rows. Live parents link to live items through the
 * relation, other versions through their version references.
 */
export function applyVersionedParentFilter(node: M2ONode | O2MNode, parents: Item[], schema: SchemaOverview) {
	const reference = getVersionReference(node.relation, schema);
	const { field } = node.relation;
	let filter: Filter;

	if (node.type === 'm2o') {
		const primary = schema.collections[node.relation.related_collection!]!.primary;
		filter = getSingleRelatedFilter(parents, field, primary, reference);
	} else {
		// The related rows hold the key of the live parent, or the id of the parent version
		const keys = getValues(parents.filter(isLiveRow), node.parentKey);

		const ids = reference
			? getValues(
					parents.filter((parent) => !isLiveRow(parent)),
					getVersionId,
				)
			: [];

		filter = getRelatedRowsFilter(field, keys, reference ?? VERSION_SYSTEM_FIELDS.id, ids);
	}

	node.query = { ...node.query, filter: mergeFilters(node.query.filter ?? null, filter) };
}

/**
 * Limit each related collection of a versioned a2o node to the rows the parent rows of that collection relate to
 */
export function applyVersionedA2OParentFilter(node: A2MNode, parents: Item[], schema: SchemaOverview) {
	const collectionField = node.relation.meta!.one_collection_field!;

	for (const collection of node.names) {
		const related = parents.filter((parent) => parent[collectionField] === collection);
		const primary = schema.collections[collection]!.primary;
		const query = node.query[collection];

		const filter = getSingleRelatedFilter(
			related,
			node.relation.field,
			primary,
			getVersionReference(node.relation, schema),
		);

		node.query[collection] = { ...query, filter: mergeFilters(query?.filter ?? null, filter), limit: -1 };
	}
}

/**
 * Rows an m2o or a2o field of the parents relates to: the live item of their key, or the version they reference if
 * they don't link to a live item
 */
function getSingleRelatedFilter(parents: Item[], field: string, primary: string, reference: string | null) {
	const keys = getValues(parents, (parent) => getRelatedKey(parent, field, primary));

	const ids = reference
		? getValues(
				parents.filter((parent) => isNil(getRelatedKey(parent, field, primary))),
				reference,
			)
		: [];

	return getRelatedRowsFilter(primary, keys, VERSION_SYSTEM_FIELDS.id, ids);
}

/**
 * Lookup of the item an m2o or a2o field of a parent relates to, see `getSingleRelatedFilter`. A reference to a
 * published version resolves to its live item.
 */
function createSingleRelatedLookup(items: Item[], field: string, primary: string, reference: string | null) {
	const live = new Map<string, Item>();
	const versions = new Map<string, Item>();

	for (const item of items) {
		if (isLiveRow(item) && !isNil(item[primary])) live.set(String(item[primary]), item);
		if (!isNil(getVersionId(item))) versions.set(String(getVersionId(item)), item);
	}

	return (parent: Item): Item | null => {
		const key = getRelatedKey(parent, field, primary);

		if (!isNil(key)) return live.get(String(key)) ?? null;

		const id = reference ? parent[reference] : null;

		return isNil(id) ? null : (versions.get(String(id)) ?? null);
	};
}

function getValues(rows: Item[], column: string | ((row: Item) => unknown)) {
	const getValue = typeof column === 'string' ? (row: Item) => row[column] : column;

	return uniq(rows.map(getValue)).filter((value) => !isNil(value));
}

/**
 * Key of the live item an m2o or a2o field of a row links to. Another node on the same field may already have replaced
 * the key with the related row, which is a version if the row doesn't link to a live item.
 */
function getRelatedKey(row: Item, field: string, primary: string) {
	const value = row[field];

	if (!isPlainObject(value)) return value;

	return isLiveRow(value) ? value[primary] : null;
}

/** Live items with one of the keys, or versions with one of the ids */
function getRelatedRowsFilter(keyColumn: string, keys: unknown[], idColumn: string, ids: unknown[]): Filter {
	const conditions: Filter[] = [];

	if (keys.length > 0) {
		conditions.push({
			_and: [{ [keyColumn]: { _in: keys } }, { [VERSION_SYSTEM_FIELDS.type]: { _eq: 'published' } }],
		} as Filter);
	}

	if (ids.length > 0) conditions.push({ [idColumn]: { _in: ids } } as Filter);

	if (conditions.length === 0) return { [keyColumn]: { _in: [] } } as Filter;

	return conditions.length === 1 ? conditions[0]! : ({ _or: conditions } as Filter);
}

/**
 * Set the m2o field of the parents to the related live item, or the referenced version if the parent doesn't link to
 * a live item
 */
export function mergeVersionedM2O(node: M2ONode, nestedItems: Item[], parents: Item[], schema: SchemaOverview) {
	const primary = schema.collections[node.relation.related_collection!]!.primary;

	const lookup = createSingleRelatedLookup(
		nestedItems,
		node.relation.field,
		primary,
		getVersionReference(node.relation, schema),
	);

	for (const parent of parents) {
		parent[node.fieldKey] = lookup(parent);
	}
}

/**
 * Add the o2m related rows to their parents: live rows to the live parent they relate to, and rows referencing a
 * version to that version
 */
export function mergeVersionedO2M(node: O2MNode, nestedItems: Item[], parents: Item[], schema: SchemaOverview) {
	const reference = getVersionReference(node.relation, schema);
	const { field } = node.relation;
	const live = new Map<string, Item>();
	const versions = new Map<string, Item>();

	for (const parent of parents) {
		parent[node.fieldKey] ??= [];

		if (isLiveRow(parent)) {
			if (!isNil(parent[node.parentKey])) live.set(String(parent[node.parentKey]), parent);
		} else if (!isNil(getVersionId(parent))) {
			versions.set(String(getVersionId(parent)), parent);
		}
	}

	for (const item of nestedItems) {
		const key = getRelatedKey(item, field, node.parentKey);

		if (isLiveRow(item) && !isNil(key)) live.get(String(key))?.[node.fieldKey].push(item);
		if (reference && !isNil(item[reference])) versions.get(String(item[reference]))?.[node.fieldKey].push(item);
	}
}

/**
 * Value of a field of a row of a versioned level, which has its version system fields under `directus_version`
 */
export function getVersionedValue(row: Item, field: string) {
	return isVersionFieldPath(field) ? row[VERSION_FIELD]?.[field.slice(VERSION_FIELD.length + 1)] : row[field];
}

/**
 * Lookup of the related item of a versioned a2o field of a parent, per related collection, see
 * `createSingleRelatedLookup`
 */
export function createVersionedA2OLookup(node: A2MNode, nestedItems: Record<string, Item[]>, schema: SchemaOverview) {
	const lookups = new Map<string, (parent: Item) => Item | null>();

	return (parent: Item, collection: string): Item | null => {
		let lookup = lookups.get(collection);

		if (!lookup) {
			const primary = schema.collections[collection]!.primary;

			lookup = createSingleRelatedLookup(
				nestedItems[collection] ?? [],
				node.relation.field,
				primary,
				getVersionReference(node.relation, schema),
			);

			lookups.set(collection, lookup);
		}

		return lookup(parent);
	};
}
