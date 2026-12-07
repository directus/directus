import { InvalidQueryError } from '@directus/errors';
import type { Query, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { getHelpers } from '../database/helpers/index.js';
import { extractPathsFromQuery } from '../permissions/modules/process-ast/utils/extract-paths-from-query.js';
import { walkAst } from '../permissions/modules/process-ast/utils/get-ast-levels.js';
import { VERSION_FIELD, VERSION_SYSTEM_FIELDS } from '../services/version-tables/constants.js';
import type { AST, NestedCollectionNode, VersionedNode } from '../types/ast.js';
import { parseFilterKey } from '../utils/parse-filter-key.js';
import {
	getRelatedCollection,
	getSystemColumn,
	isSystemField,
	mapAggregate,
	rewriteSort,
	toSystemColumn,
} from './fields.js';
import { type FilterLevel, rewriteFilter, stripSystemFilter } from './filter.js';
import { getUnionSchema } from './schema.js';

type Context = { knex: Knex; schema: SchemaOverview };

/**
 * Whether the query asks for versions, using `version=true`
 */
export function isVersionedQuery(query: Query) {
	return String(query.version) === 'true';
}

/**
 * Split the query of a node into the query on the live collection, which permissions are validated against, and the parts
 * that apply to the combined rows of live items and versions. Filters and sorts on the version system fields use the
 * `directus_version.<key>` format.
 */
export function splitVersionedQuery(collection: string, query: Query, context: Context) {
	const { knex, schema } = context;
	const { versioning } = getHelpers(knex);

	const liveQuery: Query = {
		...query,
		...(query.group ? { group: query.group.filter((field) => !isSystemField(field)) } : {}),
		...(query.aggregate
			? { aggregate: mapAggregate(query.aggregate, (fields) => fields.filter((field) => !isSystemField(field))) }
			: {}),
		filter: stripSystemFilter(query.filter),
		sort: query.sort?.filter((sort) => !isSystemField(sort.replace(/^-/, ''))) ?? null,
	};

	delete liveQuery.version;

	const collectionVersioning = schema.versioning![collection]!;
	const unionCollection = collectionVersioning.union.collection;

	// Versioned rows are linked and formatted by these columns, which an alias of the same name would replace
	const reserved = [VERSION_FIELD, ...Object.values(VERSION_SYSTEM_FIELDS), ...collectionVersioning.referenceFields];

	for (const alias of Object.keys(query.alias ?? {})) {
		if (reserved.includes(alias)) {
			throw new InvalidQueryError({ reason: `"${alias}" can't be used as an alias when reading versions` });
		}
	}

	// The fields the filter reads from the version rows of the level itself are collected under the union collection
	const shadows: FilterLevel['shadows'] = new Map([[unionCollection, new Set<string>()]]);

	// Filters on versions of related items require access to them
	const filter = query.filter
		? rewriteFilter(query.filter, {
				schema: getUnionSchema(schema),
				versioning,
				collection: unionCollection,
				hasSystemFields: true,
				references: true,
				shadows,
			})
		: null;

	const ownFields = shadows.get(unionCollection)!;
	shadows.delete(unionCollection);

	// Sorting, grouping and aggregating version rows reads the fields from the shadow table as well
	const { readPaths, actionPaths } = extractPathsFromQuery({ ...liveQuery, filter: null });

	for (const [part] of [...readPaths, ...actionPaths]) {
		if (part) ownFields.add(parseFilterKey(part.split(':')[0]!).fieldName);
	}

	const own = collectionVersioning.shadow?.collection;

	if (own && ownFields.size > 0) shadows.set(own, new Set([...(shadows.get(own) ?? []), ...ownFields]));

	const versioned: Omit<VersionedNode, 'fields' | 'reference'> = {
		query: {
			filter,
			...(query.sort ? { sort: query.sort.map(rewriteSort) } : {}),
			...(query.group ? { group: query.group.map(toSystemColumn) } : {}),
			...(query.aggregate ? { aggregate: mapAggregate(query.aggregate, (fields) => fields.map(toSystemColumn)) } : {}),
		},
		shadows: Object.fromEntries([...shadows].map(([shadow, fields]) => [shadow, [...fields]])),
	};

	return { query: liveQuery, versioning: versioned };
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
 * Mark the m2o, o2m and a2o nodes of a versioned read as versioned, which reads them from the combined rows of their
 * collection as well
 */
export function annotateVersionedNodes(
	ast: AST,
	root: ReturnType<typeof splitVersionedQuery>,
	fields: ReturnType<typeof splitVersionFields>,
	context: Context,
) {
	const { versioning } = getHelpers(context.knex);

	for (const level of walkAst(ast)) {
		if (!level.parent) {
			level.versioning = { ...root.versioning, fields: fields.systemFields.get('') ?? [], reference: null };
			continue;
		}

		const key = level.path.join('.');
		const node = level.node as NestedCollectionNode;
		const split = splitVersionedQuery(level.collection, level.query, context);
		const reference = versioning.getVersionReferenceField(node.relation.field);

		// The parent holds the references of m2o and a2o nodes, the related rows the ones of o2m nodes
		const { referenceFields } =
			context.schema.versioning![node.type === 'o2m' ? level.collection : level.parent.collection]!;

		level.query = split.query;

		if (fields.added.has(key)) level.children = [];

		level.versioning = {
			...split.versioning,
			fields: fields.systemFields.get(key) ?? [],
			reference: referenceFields.includes(reference) ? reference : null,
		};
	}
}
