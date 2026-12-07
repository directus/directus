import type {
	CollectionVersioning,
	FieldOverview,
	Relation,
	SchemaOverview,
	VersionedA2OReference,
} from '@directus/types';
import type { Knex } from 'knex';
import { partition, pick, uniq } from 'lodash-es';
import { getHelpers } from '../database/helpers/index.js';
import {
	VERSION_FIELD,
	VERSION_REFERENCE_PREFIX,
	VERSION_SYSTEM_FIELDS,
} from '../services/version-tables/constants.js';
import { isUnionCollection, isVersioningTable } from '../services/version-tables/utils.js';

/**
 * Move the shadow and link tables of the schema to the versioning of their collection, which keeps them out
 * of everything that lists the collections of the project. Version tables without their live collection are dropped.
 */
export function extractVersioning(knex: Knex, schema: SchemaOverview): SchemaOverview {
	const collectionNames = Object.keys(schema.collections).filter((name) => !isVersioningTable(name));

	const [tableRelations, relations] = partition(
		schema.relations,
		(relation) => isVersioningTable(relation.collection) || isVersioningTable(relation.related_collection ?? ''),
	);

	const { versioning: helper } = getHelpers(knex);

	const versioning = Object.fromEntries(
		collectionNames.map((collection) => [
			collection,
			createCollectionVersioning(helper, schema, collection, tableRelations),
		]),
	);

	return {
		collections: pick(schema.collections, collectionNames),
		relations,
		versioning,
	};
}

type VersioningHelper = ReturnType<typeof getHelpers>['versioning'];

/**
 * Columns that identify a row of the collection, the first one unless it's null. The primary key of a union collection
 * repeats on the versions of an item, so its rows are identified by their version id, or by the primary key for live
 * items without a published version.
 */
export function getRowKeyColumns(schema: SchemaOverview, collection: string): string[] {
	const { primary } = schema.collections[collection]!;

	return isUnionCollection(collection) ? [VERSION_SYSTEM_FIELDS.id, primary] : [primary];
}

const unionSchemas = new WeakMap<SchemaOverview, SchemaOverview>();
const builtUnionSchemas = new WeakSet<SchemaOverview>();

/**
 * The schema with the shadow and link tables, and the union collections with their relations, for reading the live
 * items of collections together with their versions. The relations of the union collections follow the ones of the
 * project, so lookups that match both find the relation of the live collection first.
 */
export function getUnionSchema(schema: SchemaOverview): SchemaOverview {
	if (!schema.versioning || builtUnionSchemas.has(schema)) return schema;

	let unionSchema = unionSchemas.get(schema);

	if (!unionSchema) {
		const entries = Object.entries(schema.versioning);

		const tables = entries
			.flatMap(([, versioning]) => [versioning.shadow, versioning.link])
			.filter((table) => table !== null);

		unionSchema = {
			collections: {
				...schema.collections,
				...Object.fromEntries(tables.map((table) => [table.collection, table])),
				...Object.fromEntries(entries.map(([, versioning]) => [versioning.union.collection, versioning.union])),
			},
			relations: [
				...schema.relations,
				...entries.flatMap(([, versioning]) => versioning.tableRelations),
				...entries.flatMap(([, versioning]) => versioning.relations),
				...entries.flatMap(([collection, versioning]) =>
					versioning.shadow ? [getPublishedVersionRelation(schema, collection, versioning.shadow.collection)] : [],
				),
			],
			versioning: schema.versioning,
		};

		unionSchemas.set(schema, unionSchema);
		builtUnionSchemas.add(unionSchema);
	}

	return unionSchema;
}

/**
 * Live collection of a union collection, with its versioning
 */
export function findUnionCollection(schema: SchemaOverview, unionCollection: string) {
	return Object.entries(schema.versioning ?? {}).find(
		([, versioning]) => versioning.union.collection === unionCollection,
	);
}

/**
 * Relation from a live collection to the published row of its shadow table, which filters on the version system fields
 * of live items that are read from the live table, like related items, are joined through. `addJoin` joins it as a single
 * row, see `isPublishedVersionRelation`.
 */
function getPublishedVersionRelation(schema: SchemaOverview, collection: string, shadow: string): Relation {
	return {
		collection: shadow,
		field: schema.collections[collection]!.primary,
		related_collection: collection,
		schema: null,
		meta: { one_field: VERSION_FIELD } as Relation['meta'],
	};
}

/**
 * Whether the relation joins the published row of the shadow table of a live collection
 */
export function isPublishedVersionRelation(relation: Relation) {
	return relation.meta?.one_field === VERSION_FIELD && isVersioningTable(relation.collection);
}

/**
 * Versioning of the collection: its shadow and link tables with their relations, and the union collection with its
 * version fields, the key of the combined rows and its relations
 *
 * @param schema - The schema with the shadow and link tables as collections
 * @param tableRelations - Relations of the shadow and link tables of all collections
 */
function createCollectionVersioning(
	helper: VersioningHelper,
	schema: SchemaOverview,
	collection: string,
	tableRelations: Relation[],
): CollectionVersioning {
	const name = helper.getUnionCollectionName(collection);
	const live = schema.collections[collection]!;
	const { primary } = live;
	const shadow = schema.collections[helper.getShadowTableName(collection)] ?? null;
	const link = schema.collections[helper.getLinkTableName(collection)] ?? null;
	const tables = [shadow?.collection, link?.collection].filter((table) => table !== undefined);

	const referenceFields = uniq([
		...Object.keys(shadow?.fields ?? {}).filter((field) => field.startsWith(VERSION_REFERENCE_PREFIX)),
		...Object.keys(link?.fields ?? {}).filter((field) => field !== primary),
	]);

	const a2oReferences = schema.relations.flatMap((relation): VersionedA2OReference[] => {
		const allowed = relation.meta?.one_allowed_collections;

		if (relation.collection !== collection || relation.related_collection || !allowed) return [];

		const reference = helper.getVersionReferenceField(relation.field);

		if (!referenceFields.includes(reference)) return [];

		return allowed
			.filter((related) => schema.collections[helper.getShadowTableName(related)])
			.map((related) => ({
				column: helper.getA2OVersionReferenceField(relation.field, related),
				reference,
				collectionField: relation.meta!.one_collection_field!,
				collection: related,
			}));
	});

	const versionField = (field: string): FieldOverview => {
		const base = shadow?.fields[field] ?? link?.fields[field] ?? shadow?.fields[VERSION_SYSTEM_FIELDS.id];

		return base
			? { ...base, field }
			: { ...live.fields[primary]!, field, type: 'string', special: [], defaultValue: null, nullable: true };
	};

	const fields: Record<string, FieldOverview> = {
		...live.fields,
		...Object.fromEntries(
			[...Object.values(VERSION_SYSTEM_FIELDS), ...referenceFields].map((field) => [field, versionField(field)]),
		),
	};

	for (const { column, reference } of a2oReferences) {
		fields[column] = { ...fields[reference]!, field: column };
	}

	// Relations of the live collection apply to the union collection as well, the references to versions of related
	// items come from the shadow table
	const relations = schema.relations.flatMap((relation): Relation[] => [
		...(relation.collection === collection ||
		(relation.collection === shadow?.collection && relation.field.startsWith(VERSION_REFERENCE_PREFIX))
			? [{ ...relation, collection: name }]
			: []),
		...(relation.related_collection === collection ? [{ ...relation, related_collection: name }] : []),
	]);

	for (const { column, collection: related } of a2oReferences) {
		relations.push({
			collection: name,
			field: column,
			related_collection: helper.getShadowTableName(related),
			schema: null,
			meta: null,
		});
	}

	return {
		union: { ...live, collection: name, fields },
		relations,
		shadow,
		link,
		// Relations between version tables belong to the table they're defined on
		tableRelations: tableRelations.filter((relation) =>
			isVersioningTable(relation.collection)
				? tables.includes(relation.collection)
				: tables.includes(relation.related_collection ?? ''),
		),
		referenceFields,
		a2oReferences,
	};
}
