import type { CollectionOverview, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { parseJsonFunction } from '../database/helpers/fn/json/parse-function.js';
import { extractPathsFromQuery } from '../permissions/utils/extract-paths-from-query.js';
import { SYSTEM_COLUMNS, VERSION_SYSTEM_FIELDS } from '../services/version-tables/constants.js';
import type { ReadLevel } from '../types/ast.js';
import { extractFunctionName } from '../utils/extract-function-name.js';
import { parseFilterKey } from '../utils/parse-filter-key.js';

/**
 * Rows of the union collection: the live items, with the system fields of their published version and their
 * version references, followed by their unpublished versions from the shadow table. Only the columns the read of the
 * level references are selected, as some databases materialize the union before the outer query reads it.
 */
export function getUnionSource(
	knex: Knex,
	schema: SchemaOverview,
	collection: string,
	level: Pick<ReadLevel, 'children' | 'query' | 'cases'>,
): Knex.QueryBuilder {
	const versioning = schema.versioning![collection]!;
	const { shadow, link } = versioning;
	const live = schema.collections[collection]!;
	const { primary } = live;
	const fields = getUnionColumns(schema, collection, level);
	const isSelected = (field: string) => fields.has(field);
	const systemFields = SYSTEM_COLUMNS.filter(isSelected);
	const referenceFields = versioning.referenceFields.filter(isSelected);

	const columns = Object.values(live.fields)
		.filter((field) => !field.alias && isSelected(field.field))
		.map((field) => field.field);

	/** Selects `alias.field`, or NULL if the table doesn't have that field */
	function column(alias: string, table: CollectionOverview | null, field: string) {
		if (table && field in table.fields) {
			return knex.ref(`${alias}.${field}`).as(field);
		}

		return knex.raw('NULL as ??', [field]);
	}

	const rows = knex
		.select([
			...columns.map((field) => column(collection, live, field)),
			...systemFields.map((field) =>
				field === VERSION_SYSTEM_FIELDS.type
					? knex.raw(`'published' as ??`, [field])
					: column('published', shadow, field),
			),
			...referenceFields.map((field) => column(link?.collection ?? '', link, field)),
		])
		.from(collection);

	// TODO-CEW: only return the system fields of the published version where the shadow cases allow reading it, wrapping them
	// in a case/when on the cases evaluated on `published`. `version_id` links references to the published version to
	// the live item, so the join has to stay. Until then, every user with access to the live items gets them.
	// Only `type` is known without the published version
	if (shadow && systemFields.some((field) => field !== VERSION_SYSTEM_FIELDS.type)) {
		rows.leftJoin({ published: shadow.collection }, function () {
			this.on(`published.${primary}`, '=', `${collection}.${primary}`).andOnVal(
				`published.${VERSION_SYSTEM_FIELDS.type}`,
				'=',
				'published',
			);
		});
	}

	if (link && referenceFields.length > 0) {
		rows.leftJoin(link.collection, `${link.collection}.${primary}`, `${collection}.${primary}`);
	}

	if (shadow) {
		const table = shadow.collection;

		// Published versions are the live row
		rows.unionAll([
			knex
				.select([...columns, ...systemFields, ...referenceFields].map((field) => column(table, shadow, field)))
				.from(table)
				.whereNot(`${table}.${VERSION_SYSTEM_FIELDS.type}`, 'published'),
		]);
	}

	return rows;
}

/**
 * Columns of the union collection the read of a level references: its fields, the keys its nested nodes are linked by,
 * the fields searched, and the first field of every path in its query and permission cases. Relational paths start at
 * the local foreign key, or at an alias of an o2m relation, which is linked by the primary key. Aliases that aren't
 * columns are never selected.
 */
function getUnionColumns(
	schema: SchemaOverview,
	collection: string,
	{ children, query, cases }: Pick<ReadLevel, 'children' | 'query' | 'cases'>,
) {
	const { primary } = schema.collections[collection]!;
	const columns = new Set<string>([primary, VERSION_SYSTEM_FIELDS.id]);

	const addField = (field: string) =>
		columns.add(
			extractFunctionName(field) === 'json' ? parseJsonFunction(field).field : parseFilterKey(field).fieldName,
		);

	// `applySearch` narrows these by type and permissions, the columns of the permission rules come from `cases`
	if (query.search) {
		for (const field of Object.values(schema.collections[collection]!.fields)) {
			if (field.searchable !== false && !field.special.includes('conceal')) columns.add(field.field);
		}
	}

	for (const child of children) {
		if (child.type === 'field') {
			addField(child.name);
		} else if (child.type === 'm2o' || child.type === 'a2o') {
			columns.add(child.relation.field);
		}
	}

	const { readPaths, actionPaths } = extractPathsFromQuery(query);
	const casePaths = cases.flatMap((filter) => extractPathsFromQuery({ filter }).readPaths);

	for (const [field] of [...readPaths, ...actionPaths, ...casePaths]) {
		if (field) addField(field.split(':')[0]!);
	}

	// a2o relations are joined and linked by their collection column as well
	for (const relation of schema.relations) {
		const collectionField = relation.meta?.one_collection_field;

		if (relation.collection === collection && collectionField && columns.has(relation.field)) {
			columns.add(collectionField);
		}
	}

	return columns;
}
