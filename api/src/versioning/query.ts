import { InvalidQueryError } from '@directus/errors';
import type { Query, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { getHelpers } from '../database/helpers/index.js';
import { extractPathsFromQuery } from '../permissions/modules/process-ast/utils/extract-paths-from-query.js';
import { walkAst } from '../permissions/modules/process-ast/utils/get-ast-levels.js';
import { VERSION_FIELD, VERSION_SYSTEM_FIELDS } from '../services/version-tables/constants.js';
import type { AST, NestedCollectionNode } from '../types/ast.js';
import { parseFilterKey } from '../utils/parse-filter-key.js';
import {
	getRelatedCollection,
	getSystemColumn,
	isSystemField,
	mapAggregate,
	rewriteSort,
	toSystemColumn,
} from './fields.js';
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

	// Versioned rows are linked and formatted by these columns, which an alias of the same name would replace
	const reserved = [VERSION_FIELD, ...Object.values(VERSION_SYSTEM_FIELDS), ...collectionVersioning.referenceFields];

	for (const alias of Object.keys(query.alias ?? {})) {
		if (reserved.includes(alias)) {
			throw new InvalidQueryError({ reason: `"${alias}" can't be used as an alias when reading versions` });
		}
	}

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
 * Remove the version system fields from the requested fields, collected per relational path (`''` for the root).
 * Relations that only have version system fields requested select their primary key instead, so their node exists;
 * their paths are listed in `added`.
 */
export function splitVersionFields(schema: SchemaOverview, collection: string, fields: string[]) {
	const result: string[] = [];
	const systemFields = new Map<string, Set<string>>();
	const added = new Set<string>();

	for (const field of fields) {
		const path = field.split('.');
		const index = path.indexOf(VERSION_FIELD);

		if (index === -1) {
			result.push(field);
			continue;
		}

		const prefix = path.slice(0, index);
		const related = prefix.length > 0 ? getRelatedCollection(schema, collection, prefix) : collection;

		// Aliases aren't resolved here, and a2o related items require the related collection, `item:articles`
		if (!related) {
			throw new InvalidQueryError({
				reason: `"${field}" doesn't point to a related collection, aliases and a2o fields without a collection aren't supported for "${VERSION_FIELD}"`,
			});
		}

		const key = prefix.join('.');
		const keys = systemFields.get(key) ?? new Set<string>();
		const systemKey = path[index + 1];

		if (!systemKey || systemKey === '*') {
			Object.keys(VERSION_SYSTEM_FIELDS).forEach((systemKey) => keys.add(systemKey));
		} else {
			getSystemColumn(systemKey);
			keys.add(systemKey);
		}

		systemFields.set(key, keys);

		if (prefix.length > 0) added.add(key);
	}

	for (const key of added) {
		const hasFields = result.some((field) => field.startsWith(`${key}.`));

		if (hasFields) {
			added.delete(key);
			continue;
		}

		const related = getRelatedCollection(schema, collection, key.split('.'))!;
		result.push(`${key}.${schema.collections[related]!.primary}`);
	}

	return {
		fields: result,
		systemFields: new Map([...systemFields].map(([key, keys]) => [key, [...keys]])),
		added,
	};
}

/**
 * Mark the levels of a versioned read as versioned, which reads them from the combined rows of their collection, with
 * the shadow tables their query reads
 */
export function annotateVersionedNodes(
	ast: AST,
	rootShadows: Record<string, string[]>,
	fields: ReturnType<typeof splitVersionFields>,
	context: Context,
) {
	const { versioning } = getHelpers(context.knex);

	for (const level of walkAst(ast)) {
		if (!level.parent) {
			level.versioning = { shadows: rootShadows, fields: fields.systemFields.get('') ?? [], reference: null };
			continue;
		}

		const key = level.path.join('.');
		const { shadows } = rewriteVersionedQuery(level.collection, level.query, context);

		const node = level.node as NestedCollectionNode;
		const reference = versioning.getVersionReferenceField(node.relation.field);

		// The parent holds the references of m2o and a2o nodes, the related rows the ones of o2m nodes
		const { referenceFields } =
			context.schema.versioning![node.type === 'o2m' ? level.collection : level.parent.collection]!;

		if (fields.added.has(key)) level.children = [];

		level.versioning = {
			shadows,
			fields: fields.systemFields.get(key) ?? [],
			reference: referenceFields.includes(reference) ? reference : null,
		};
	}
}
