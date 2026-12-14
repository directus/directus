import type { SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { mapValues, partition, pickBy } from 'lodash-es';
import { getHelpers } from '../database/helpers/index.js';
import { isVersioningTable } from '../services/version-tables/utils.js';
import { createCollectionVersioning } from '../versioning/schema.js';

/**
 * Schema with versioning from a schema that holds the shadow and link tables as collections, the way `getSchema`
 * separates them while reading the database
 */
export function withVersioning(knex: Knex, schema: SchemaOverview): SchemaOverview {
	const [tableRelations, relations] = partition(
		schema.relations,
		(relation) => isVersioningTable(relation.collection) || isVersioningTable(relation.related_collection ?? ''),
	);

	const live = {
		collections: pickBy(schema.collections, (_, name) => !isVersioningTable(name)),
		relations,
	};

	const tables = pickBy(schema.collections, (_, name) => isVersioningTable(name));

	const { versioning: helper } = getHelpers(knex);

	return {
		...live,
		versioning: mapValues(live.collections, (_, collection) =>
			createCollectionVersioning(helper, live, tables, collection, tableRelations),
		),
	};
}
