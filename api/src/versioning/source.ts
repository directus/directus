import type { CollectionOverview, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { VERSION_SYSTEM_FIELDS } from '../services/version-tables/constants.js';

/**
 * Rows of the union collection: the live items, with the system fields of their published version and their
 * version references, followed by their unpublished versions from the shadow table.
 */
export function getUnionSource(knex: Knex, schema: SchemaOverview, collection: string): Knex.QueryBuilder {
	const { shadow, link, referenceFields } = schema.versioning![collection]!;
	const live = schema.collections[collection]!;
	const { primary } = live;
	const systemFields: string[] = Object.values(VERSION_SYSTEM_FIELDS);

	const columns = Object.values(live.fields)
		.filter((field) => !field.alias)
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

	if (shadow) {
		rows.leftJoin({ published: shadow.collection }, function () {
			this.on(`published.${primary}`, '=', `${collection}.${primary}`).andOnVal(
				`published.${VERSION_SYSTEM_FIELDS.type}`,
				'=',
				'published',
			);
		});
	}

	if (link) {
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
