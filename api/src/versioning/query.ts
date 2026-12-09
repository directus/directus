import { InvalidQueryError } from '@directus/errors';
import type { Query, Relation, SchemaOverview } from '@directus/types';
import { getRelationInfo } from '@directus/utils';
import type { Knex } from 'knex';
import { getHelpers } from '../database/helpers/index.js';
import { extractPathsFromQuery } from '../permissions/modules/process-ast/utils/extract-paths-from-query.js';
import { VERSION_FIELD, VERSION_SYSTEM_FIELDS } from '../services/version-tables/constants.js';
import type { VersionedNode } from '../types/ast.js';
import { parseFilterKey } from '../utils/parse-filter-key.js';
import { assertSystemColumn, isSystemField, toSystemColumn } from './fields.js';
import { rewriteFilter } from './filter.js';
import { getA2ORelatedCollection, getUnionSchema } from './schema.js';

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
 * well.
 */
export function rewriteVersionedQuery(collection: string, query: Query, context: Context): Query {
	const rewritten: Query = { ...query };

	if (query.filter) {
		rewritten.filter = rewriteFilter(
			query.filter,
			{
				collection: context.schema.versioning![collection]!.union.collection,
				hasSystemFields: true,
				references: true,
			},
			{ schema: getUnionSchema(context.schema), versioning: getHelpers(context.knex).versioning },
		);
	}

	if (query.sort) {
		rewritten.sort = query.sort.map((sort) =>
			sort.startsWith('-') ? `-${toSystemColumn(sort.slice(1))}` : toSystemColumn(sort),
		);
	}

	if (query.group) rewritten.group = query.group.map(toSystemColumn);

	if (query.aggregate) {
		rewritten.aggregate = Object.fromEntries(
			Object.entries(query.aggregate).map(([func, fields]) => [func, fields.map(toSystemColumn)]),
		);
	}

	return rewritten;
}

/** Shadow tables by name, with the fields read from them */
export type Shadows = Map<string, Set<string>>;

const SYSTEM_COLUMNS: string[] = Object.values(VERSION_SYSTEM_FIELDS);

/**
 * The shadow tables the query of a versioned level reads, its own one included, with the fields it reads from them,
 * which require read access. Follows the paths of the rewritten query through the union schema, so the shadow tables
 * are the ones the SQL reads: the level's own one, the versions referenced by its filters and the published versions of
 * live items filtered on version system fields.
 */
export function getVersionedQueryShadows(collection: string, query: Query, context: Context): Shadows {
	const { relations } = getUnionSchema(context.schema);
	const { union, shadow: own } = context.schema.versioning![collection]!;

	const shadowTables = new Set(
		Object.values(context.schema.versioning!).flatMap(({ shadow }) => shadow?.collection ?? []),
	);

	const shadows: Shadows = new Map(own ? [[own.collection, new Set()]] : []);
	const shadowFields = (shadow: string) => shadows.get(shadow) ?? shadows.set(shadow, new Set()).get(shadow)!;
	const { readPaths, actionPaths } = extractPathsFromQuery(rewriteVersionedQuery(collection, query, context));

	for (const path of [...readPaths, ...actionPaths]) {
		let current = union.collection;
		// Shadow table the fields of the current rows are read from, the own one for the version rows of the level
		let shadow = own?.collection ?? null;

		for (const part of path) {
			const [field, a2oCollection] = part.split(':') as [string, string | undefined];
			const { relation, oppositeCollection } = getRelationInfo(relations, current, field);

			const related =
				a2oCollection && relation
					? getA2ORelatedCollection(context.schema, relation, a2oCollection)
					: (a2oCollection ?? oppositeCollection);

			const isReference = !!related && shadowTables.has(related);

			// References to versions and system columns aren't fields that permissions grant
			if (isReference) shadowFields(related);
			else if (shadow && !SYSTEM_COLUMNS.includes(field)) shadowFields(shadow).add(parseFilterKey(field).fieldName);

			if (!related) break;

			current = related;
			shadow = isReference ? related : null;
		}
	}

	return shadows;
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
