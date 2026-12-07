import { InvalidQueryError } from '@directus/errors';
import type { Query, Relation, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { getHelpers } from '../database/helpers/index.js';
import { extractPathsFromQuery } from '../permissions/modules/process-ast/utils/extract-paths-from-query.js';
import { VERSION_FIELD, VERSION_SYSTEM_FIELDS } from '../services/version-tables/constants.js';
import type { VersionedNode } from '../types/ast.js';
import { parseFilterKey } from '../utils/parse-filter-key.js';
import { assertSystemColumn, isSystemField, mapAggregate, rewriteSort, toSystemColumn } from './fields.js';
import { type FilterLevel, rewriteFilter, shadowFields } from './filter.js';
import { getUnionSchema } from './schema.js';

type Context = { knex: Knex; schema: SchemaOverview };

/**
 * Whether the query asks for versions, using `version=true`
 */
export function isVersionedQuery(query: Query) {
	return String(query.version) === 'true';
}

/**
 * Rewrite the query of a versioned level for the combined rows of live items and versions: version system fields
 * (`directus_version.<key>`) map to their columns, and filters on m2o and a2o relations match referenced versions as
 * well. Also returns the shadow tables the query reads, with the fields it reads from them, which require read access.
 */
export function rewriteVersionedQuery(collection: string, query: Query, context: Context) {
	const { knex, schema } = context;
	const { versioning } = getHelpers(knex);
	const collectionVersioning = schema.versioning![collection]!;
	const unionCollection = collectionVersioning.union.collection;

	// The version rows of the level read their fields from its own shadow table
	const own = collectionVersioning.shadow?.collection ?? null;
	const shadows: FilterLevel['shadows'] = new Map();

	const filter = query.filter
		? rewriteFilter(query.filter, {
				schema: getUnionSchema(schema),
				versioning,
				collection: unionCollection,
				hasSystemFields: true,
				references: true,
				shadow: own,
				shadows,
			})
		: null;

	// Sorting, grouping and aggregating version rows reads the fields from the shadow table as well
	if (own) {
		const { readPaths, actionPaths } = extractPathsFromQuery({ ...query, filter: null });

		for (const [part] of [...readPaths, ...actionPaths]) {
			if (part && !isSystemField(part)) shadowFields(shadows, own).add(parseFilterKey(part.split(':')[0]!).fieldName);
		}
	}

	const rewritten: Query = {
		...query,
		filter,
		...(query.sort ? { sort: query.sort.map(rewriteSort) } : {}),
		...(query.group ? { group: query.group.map(toSystemColumn) } : {}),
		...(query.aggregate ? { aggregate: mapAggregate(query.aggregate, (fields) => fields.map(toSystemColumn)) } : {}),
	};

	return {
		query: rewritten,
		shadows: Object.fromEntries([...shadows].map(([shadow, fields]) => [shadow, [...fields]])),
	};
}

/**
 * Throw on aliases of a versioned level named like the columns its combined rows are linked and formatted by, which the
 * alias would replace
 */
export function assertVersionedAliases(collection: string, query: Query, schema: SchemaOverview) {
	const reserved = [
		VERSION_FIELD,
		...Object.values(VERSION_SYSTEM_FIELDS),
		...schema.versioning![collection]!.referenceFields,
	];

	for (const alias of Object.keys(query.alias ?? {})) {
		if (reserved.includes(alias)) {
			throw new InvalidQueryError({ reason: `"${alias}" can't be used as an alias when reading versions` });
		}
	}
}

/**
 * Split the version system fields of one level, `directus_version.<key>` and `directus_version.*`, off its fields. They
 * are returned under `directus_version` instead of being selected.
 */
export function splitVersionFields(fields: string[]) {
	const rest: string[] = [];
	const keys = new Set<string>();

	for (const field of fields) {
		if (!isSystemField(field)) {
			rest.push(field);
			continue;
		}

		const key = field.slice(VERSION_FIELD.length + 1);

		if (key === '*') {
			for (const systemKey of Object.keys(VERSION_SYSTEM_FIELDS)) keys.add(systemKey);
			continue;
		}

		if (!key) {
			throw new InvalidQueryError({
				reason: `"${VERSION_FIELD}" can't be requested directly, use "${VERSION_FIELD}.*" or "${VERSION_FIELD}.<field>"`,
			});
		}

		assertSystemColumn(key);
		keys.add(key);
	}

	return { fields: rest, versionFields: [...keys] };
}

/**
 * Versioning of a level that is read from the combined rows of its collection. Nested levels link to their parent by
 * the reference column of their relation, which is on the parent rows for m2o and a2o relations and on the related rows
 * for o2m relations, the collection of the relation either way.
 */
export function getVersionedNode(fields: string[], relation: Relation | null, context: Context): VersionedNode {
	if (!relation) return { fields, reference: null };

	const reference = getHelpers(context.knex).versioning.getVersionReferenceField(relation.field);
	const { referenceFields } = context.schema.versioning![relation.collection]!;

	return { fields, reference: referenceFields.includes(reference) ? reference : null };
}
