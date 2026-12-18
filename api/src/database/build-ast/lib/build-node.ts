import { InvalidQueryError } from '@directus/errors';
import type { FieldOverview, Query, Relation } from '@directus/types';
import { getRelationInfo, isCollectionActive } from '@directus/utils';
import { isEmpty, uniq } from 'lodash-es';
import { assertCollectionActiveWithRules } from '../../../permissions/modules/assert-collection-active/assert-collection-active.js';
import { createFieldsForbiddenError } from '../../../permissions/utils/create-error.js';
import { applyFunctionToColumnName } from '../../../utils/apply-function-to-column-name.js';
import { extractFunctionName } from '../../../utils/extract-function-name.js';
import { parseFilterKey } from '../../../utils/parse-filter-key.js';
import { parseJsonFunction } from '../../helpers/fn/json/parse-function.js';
import type { BuildContext } from '../build-ast.js';
import { assertQueryable } from '../utils/assert-queryable.js';
import { assertScopeAllowed } from '../utils/assert-scope-allowed.js';
import { findRelation } from '../utils/find-relation.js';
import { getAllowedFields } from '../utils/get-allowed-fields.js';
import { isRelationTraversable } from '../utils/is-relation-traversable.js';
import { childQuery } from './child-query.js';
import { type ClassifiedField, classifyField } from './classify-field.js';
import {
	assertCaseResolves,
	assertCasesResolve,
	getGuardedByAll,
	resolveCases,
	type ResolvedCase,
} from './resolve-cases.js';
import { type ResolvedFunction, resolvePath } from './resolve-path.js';
import { assertAggregateQuery, type ResolvedQuery, resolveQuery } from './resolve-query.js';

/**
 * One collection's read AST, validated against the schema and read rules.
 * Its properties describe this node only, with nested nodes under `relations`.
 */
export interface ASTNode {
	/** The collection the node reads */
	collection: string;
	/** The columns that identify a row (e.g. primary key) */
	keyColumns: string[];
	/** The columns to select, plus the keys the read needs but the query didn't request (e.g. foreign keys) */
	columns: ResolvedColumn[];
	/** The requested relational fields */
	relations: ResolvedRelation[];
	/** The query (e.g. filter, sort, limit) */
	query: ResolvedQuery;
	/** The read rules that govern row readability (i.e. item rules). `[]` for full access (e.g. admin) */
	cases: ResolvedCase[];
	/** Where each value lands in the returned item, in order of requested fields and relations, then aggregates */
	outputPaths: string[][];
	/**
	 * What each alias stands for, so `PayloadService` can process its values: the field for a query `alias`, the
	 * expression for a `json(...)` column (e.g. `headline` → `title`, `data_a_json` → `json(data, a)`)
	 */
	aliasMap: Record<string, string>;
}

export interface ResolvedColumn {
	/** The requested key, alias or function included (e.g. `year(date_created)`), which identifies the column */
	fieldKey: string;
	/** The schema overview of the field this column selects */
	field: FieldOverview;
	/** The function (e.g. `year`, a json path, `count(o2m)`) to apply to the field, if any */
	fn: ResolvedFunction | null;
	/** The column's SQL alias, so its key in each fetched row (e.g. `date_created_year` for `year(date_created)`) */
	as: string;
	/** Indexes of the `cases` that grant this field; rows matching none get `null` for it. `[]` always returns it */
	guardedBy: number[];
}

export type ResolvedRelation = {
	/** The requested key, alias included, under which each row holds the related value */
	fieldKey: string;
	/** The foreign key column, on the parent for m2o and a2o, on the child for o2m */
	foreignKey: string;
	/** Each related collection, keyed by its name: one for m2o and o2m, one per collection for a2o */
	nodes: Record<string, ASTNode>;
	/** Indexes of the `cases` that grant this field; rows matching none get `null` for it. `[]` always returns it */
	guardedBy: number[];
} & (
	| {
			/** The relation as seen from this node */
			type: 'm2o' | 'o2m';
			collectionField: null;
	  }
	| {
			/** The relation as seen from this node */
			type: 'a2o';
			/** The parent's column holding each item's related collection */
			collectionField: string;
	  }
);

/** A field read as a relation: the field it reads, without its alias, and the relation with its nested nodes */
type RelationField = { field: string; relation: ResolvedRelation };

/** A field read as a column: as classified, with the column it selects, or `null` when its field doesn't exist */
type ColumnField = ClassifiedColumn & { column: ResolvedColumn | null };

/** A requested key classified as a column */
type ClassifiedColumn = Extract<ClassifiedField, { type: 'field' | 'json' | 'count' }>;

/** A path requested under a relational key, if any, and the a2o collection it's scoped to, if any */
type NestedPath = Pick<Extract<ClassifiedField, { type: 'relational' }>, 'scope' | 'rest'>;

export interface BuildNodeInput {
	/** The collection the node reads */
	collection: string;
	/** The node's query, with its defaults (see `buildAst` and `childQuery`) */
	query: Query & { fields: string[] };
	/** The node's full path, by field name rather than alias (e.g. `''` for the root, `author.comments`, `item:pages`) */
	nodePath: string;
	/** How the node was reached, if it's nested */
	parent?: { relation: Relation; type: ResolvedRelation['type'] };
}

/**
 * Builds a node and its nested nodes: its fields in requested order, then the injected keys, the query, and the cases
 * that guard the fields.
 */
export function buildNode(input: BuildNodeInput, ctx: BuildContext): ASTNode {
	const { collection, query, nodePath, parent } = input;
	const collectionOverview = ctx.schema.collections[collection]!;

	const columns = new Map<string, ResolvedColumn>();
	const relations: ResolvedRelation[] = [];
	const outputPaths: string[][] = [];
	const jsonAliases: Record<string, string> = {};
	const guarded: GuardedField[] = [];

	// A column the query needs but wasn't requested (e.g. a foreign key) is injected but not returned
	const inject = (field: string) => {
		if (!columns.has(field)) {
			columns.set(field, {
				fieldKey: field,
				field: collectionOverview.fields[field]!,
				fn: null,
				as: field,
				guardedBy: [],
			});
		}
	};

	for (const field of resolveQueryableFields(input, ctx)) {
		if ('relation' in field) {
			const { relation } = field;

			if (relation.type !== 'o2m') inject(relation.foreignKey);
			if (relation.collectionField) inject(relation.collectionField);

			relations.push(relation);
			outputPaths.push([relation.fieldKey]);

			guarded.push({
				name: field.field,
				reads: relation.collectionField ? [relation.collectionField] : [],
				target: relation,
			});
		} else {
			const { column } = field;

			if (column) columns.set(column.fieldKey, column);

			outputPaths.push([field.resultKey]);
			guarded.push({ name: field.field, reads: [], target: column });

			if (field.type === 'json') {
				jsonAliases[applyFunctionToColumnName(field.fieldKey)] = field.name;
			}
		}
	}

	if (parent?.type === 'o2m') {
		inject(parent.relation.field);

		if (parent.relation.meta?.sort_field) {
			inject(parent.relation.meta.sort_field);
		}
	}

	// Grouped or aggregated rows aren't items, so they have no primary key
	const isAggregated = !!query.group || !isEmpty(query.aggregate);

	if (!isAggregated) {
		inject(collectionOverview.primary);
	}

	const resolvedQuery = resolveQuery(ctx, collection, query, nodePath, jsonAliases);

	for (const { path } of resolvedQuery.aggregates ?? []) {
		if (path && path.hops.length === 0) guarded.push({ name: path.field.field, reads: [], target: null });
	}

	const cases = ctx.rules ? resolveNodeCases(ctx, collection, guarded, nodePath) : [];

	if (isAggregated) assertAggregateQuery(resolvedQuery);

	return {
		collection,
		keyColumns: [collectionOverview.primary],
		columns: [...columns.values()],
		relations,
		query: resolvedQuery,
		cases,
		// Aggregate rows hold only the requested functions, so each is kept whole, even an empty one
		outputPaths: [...outputPaths, ...Object.keys(query.aggregate ?? {}).map((fn) => [fn])],
		aliasMap: { ...query.alias, ...jsonAliases },
	};
}

/** A requested key's column, if requested as one, and its nested paths, if relational */
interface RequestedKey {
	columnField: ColumnField | null;
	/** The paths requested under the key, in requested order, if it's relational */
	nestedPaths: NestedPath[] | null;
}

/**
 * Resolves a node's requested fields in requested order, each as its relation with its nested nodes, or else its
 * column. A key whose related collection the user can't read (see `buildRelationField`) falls back to its column, or is
 * left out when it has none.
 */
function resolveQueryableFields(input: BuildNodeInput, ctx: BuildContext): (ColumnField | RelationField)[] {
	const { collection, query, nodePath } = input;
	// In order of first appearance, a relational key under its root
	const keys = new Map<string, RequestedKey>();

	for (const fieldKey of expandWildcards(input, ctx)) {
		const classified = classifyField(ctx, collection, fieldKey, query.alias);
		const key = classified.type === 'relational' ? classified.root : fieldKey;
		const requested = keys.get(key) ?? { columnField: null, nestedPaths: null };

		keys.set(key, requested);

		if (classified.type === 'relational') {
			(requested.nestedPaths ??= []).push({ scope: classified.scope, rest: classified.rest });
		} else {
			const column = resolveColumn({ collection, nodePath, classified }, ctx);

			requested.columnField = { ...classified, column };
		}
	}

	// Relations are built only once every key is read: a relation's nested fields can come after its first key (e.g.
	// `author.name,title,author.id`), and a later key can make a column a relation root (e.g. `author,author.name`)
	const fields: (ColumnField | RelationField)[] = [];

	for (const [fieldKey, { columnField, nestedPaths }] of keys) {
		// A relation that resolves takes the place of a column under the same key
		const relationField = nestedPaths
			? buildRelationField({ collection, query, nodePath, fieldKey, nestedPaths }, ctx)
			: null;

		const field = relationField ?? columnField;

		if (field) fields.push(field);
	}

	return fields;
}

interface ResolveColumnOptions extends Pick<BuildNodeInput, 'collection' | 'nodePath'> {
	/** The requested key, classified as a column */
	classified: ClassifiedColumn;
}

/**
 * The column a requested key selects, resolved and checked like a sort's path. A count whose argument nests
 * parentheses (e.g. `count((comments))`) names no field: its field and collection are checked, but it isn't selected.
 */
function resolveColumn(options: ResolveColumnOptions, ctx: BuildContext): ResolvedColumn | null {
	const { collection, nodePath, classified } = options;

	if (classified.type === 'count' && !ctx.schema.collections[collection]!.fields[classified.field]) {
		const { counted } = classified;
		assertQueryable({ collection, field: counted.field, nodePath }, ctx);
		assertQueryable({ collection: counted.collection, nodePath: getChildNodePath(nodePath, counted.field) }, ctx);
		return null;
	}

	const { field, fn } = resolvePath(ctx, collection, [classified.name], 'user', nodePath, 'column');

	return { fieldKey: classified.fieldKey, field, fn, as: classified.resultKey, guardedBy: [] };
}

interface BuildRelationFieldOptions extends Pick<BuildNodeInput, 'collection' | 'query' | 'nodePath'> {
	/** The requested key, alias included */
	fieldKey: string;
	/** The paths requested under the key, in requested order */
	nestedPaths: NestedPath[];
}

/**
 * Builds a relational field and its nested nodes. Returns null, without an error, for an m2o or o2m whose related
 * collection the user can't read. Throws for a field that isn't a relation (e.g. `title.id`, an implicit `$FOLLOW`) and
 * for a collection scope on an m2o or o2m.
 */
function buildRelationField(options: BuildRelationFieldOptions, ctx: BuildContext): RelationField | null {
	const { collection, query, nodePath, fieldKey, nestedPaths } = options;
	const fieldName = query.alias && fieldKey in query.alias ? query.alias[fieldKey]! : fieldKey;
	const relation = findRelation(ctx.schema, collection, fieldName);

	const { relationType, oppositeCollection } = relation
		? getRelationInfo([relation], collection, fieldName)
		: { relationType: null, oppositeCollection: null };

	if (relation && relationType === 'a2o') return buildA2oField({ ...options, relation }, ctx);

	const isRelated = (relationType === 'm2o' || relationType === 'o2m') && oppositeCollection !== null;
	const isScoped = nestedPaths.some(({ scope }) => scope !== null);

	if (relation && isRelated && !isScoped) {
		return buildRelatedField({ ...options, relation, relationType, relatedCollection: oppositeCollection }, ctx);
	}

	assertQueryable({ collection, field: fieldName, nodePath }, ctx);

	throw new InvalidQueryError({
		reason: isRelated
			? 'A collection scope can only be used on a many-to-any field'
			: `Field "${fieldKey}" in collection "${collection}" is not a relational field`,
	});
}

interface BuildRelatedFieldOptions extends BuildRelationFieldOptions {
	relation: Relation;
	relationType: 'm2o' | 'o2m';
	/** The collection on the other side of the relation */
	relatedCollection: string;
}

/** Builds an m2o or o2m field and its related collection's node, from unscoped nested paths */
function buildRelatedField(options: BuildRelatedFieldOptions, ctx: BuildContext): RelationField | null {
	const { collection, query, nodePath, fieldKey, relation, relationType, relatedCollection, nestedPaths } = options;
	const field = relationType === 'o2m' ? relation.meta!.one_field! : relation.field;

	// Skip related collections the user can't read
	if (ctx.rules && !ctx.rules.read.has(relatedCollection)) return null;

	assertQueryable({ collection, field, nodePath }, ctx);
	assertCollectionActiveWithRules({ collection: relatedCollection, rules: ctx.rules }, ctx);

	const parent = { relation, type: relationType };
	const fields = nestedPaths.flatMap(({ rest }) => (rest === null ? [] : [rest]));

	const node = buildNode(
		{
			collection: relatedCollection,
			query: childQuery(ctx, query, fieldKey, parent, fields),
			nodePath: getChildNodePath(nodePath, field),
			parent,
		},
		ctx,
	);

	return {
		field,
		relation: {
			type: relationType,
			fieldKey,
			foreignKey: relation.field,
			nodes: { [relatedCollection]: node },
			guardedBy: [],
			collectionField: null,
		},
	};
}

interface BuildA2oFieldOptions extends BuildRelationFieldOptions {
	relation: Relation;
}

/**
 * Builds an a2o field and a node per active, readable allowed collection, requested or not, each reading the unscoped
 * paths and its own scoped ones in requested order.
 */
function buildA2oField(options: BuildA2oFieldOptions, ctx: BuildContext): RelationField {
	const { collection, query, nodePath, fieldKey, relation, nestedPaths } = options;
	const parent = { relation, type: 'a2o' as const };
	const fieldPath = getChildNodePath(nodePath, relation.field);

	assertQueryable({ collection, field: relation.field, nodePath }, ctx);
	assertQueryable({ collection, field: relation.meta!.one_collection_field!, nodePath }, ctx);

	for (const scopedCollection of uniq(nestedPaths.flatMap(({ scope }) => (scope === null ? [] : [scope])))) {
		const scopePath = `${fieldPath}:${scopedCollection}`;

		assertScopeAllowed({ relation, collection: scopedCollection, nodePath: scopePath });
		assertQueryable({ collection: scopedCollection, nodePath: scopePath }, ctx);
	}

	const allowedCollections = relation.meta!.one_allowed_collections!.filter(
		(allowed) =>
			isCollectionActive(ctx.schema.collections[allowed]) && (ctx.rules === null || ctx.rules.read.has(allowed)),
	);

	// TODO an a2o node with no requested fields collapses using the parent's primary key name (strip-rows.ts), so
	// it's `undefined` when the two collections name their primary keys differently
	const nodes: Record<string, ASTNode> = {};

	for (const scopedCollection of allowedCollections) {
		const fields = nestedPaths.flatMap(({ scope, rest }) =>
			rest !== null && (scope === null || scope === scopedCollection) ? [rest] : [],
		);

		nodes[scopedCollection] = buildNode(
			{
				collection: scopedCollection,
				query: childQuery(ctx, query, `${fieldKey}:${scopedCollection}`, parent, fields),
				nodePath: `${fieldPath}:${scopedCollection}`,
				parent,
			},
			ctx,
		);
	}

	return {
		field: relation.field,
		relation: {
			type: 'a2o',
			fieldKey,
			foreignKey: relation.field,
			nodes,
			guardedBy: [],
			collectionField: relation.meta!.one_collection_field!,
		},
	};
}

/**
 * A requested or aggregated field, with the column or relation that takes its `guardedBy`, or `null` when none was
 * added
 */
interface GuardedField {
	name: string;
	/** Other fields it's read with (e.g. an a2o's collection field) */
	reads: string[];
	target: { guardedBy: number[] } | null;
}

/**
 * Resolves the node's cases and sets `guardedBy` on each requested field's column or relation. Throws if a rule the SQL
 * needs doesn't resolve.
 */
export function resolveNodeCases(
	ctx: BuildContext,
	collection: string,
	fields: GuardedField[],
	nodePath: string,
): ResolvedCase[] {
	// Aliases and functions can name the same field more than once
	const access = resolveCases(ctx, collection, uniq(fields.map(({ name }) => name)));

	assertCasesResolve(collection, access.cases);

	for (const { name, reads, target } of fields) {
		const guardedBy = getGuardedByAll(access, [name, ...reads]);

		if (!guardedBy) throw createFieldsForbiddenError(nodePath, collection, reads);

		for (const index of guardedBy) {
			assertCaseResolves(collection, access.cases[index]!);
		}

		if (target) target.guardedBy = guardedBy;
	}

	return access.cases;
}

/**
 * Expands wildcards against the read rules. `*` becomes the allowed fields, then the aliases of allowed fields.
 * `*.rest` becomes each traversable relational field with the rest of the path, then the other allowed fields, then
 * the same aliases, an alias of a relational field taking the rest of the path. Allowed fields are in schema order,
 * without an o2m that can't be followed, which has no column. When no rule allows a field, nothing is read, wildcard
 * or not.
 */
function expandWildcards(
	options: Pick<BuildNodeInput, 'collection' | 'query' | 'parent'>,
	ctx: BuildContext,
): string[] {
	const { collection, query, parent } = options;
	const fieldsInCollection = Object.keys(ctx.schema.collections[collection]!.fields);
	const allowed = getAllowedFields(ctx, collection);

	const allowedFields =
		allowed === null || allowed.has('*')
			? fieldsInCollection
			: fieldsInCollection.filter((field) => allowed.has(field));

	if (allowedFields.length === 0) return [];

	if (!query.fields.some((fieldKey) => fieldKey === '*' || fieldKey.startsWith('*.'))) return query.fields;

	// The fields `*` expands to, and the relations among them `*.rest` nests into
	const readableFields: string[] = [];
	const traversedRelations = new Set<string>();

	for (const field of allowedFields) {
		const relation = findRelation(ctx.schema, collection, field);

		if (!relation) {
			readableFields.push(field);
			continue;
		}

		const isTraversable = isRelationTraversable(ctx.schema, collection, field, relation);
		// An m2o or a2o is a column too, so its foreign key stays when its relation can't be followed
		const isForeignKey = relation.collection === collection && relation.field === field;
		const shouldSkipBacklink = query.backlink === false && relation === parent?.relation;

		if (isTraversable || isForeignKey) readableFields.push(field);
		if (isTraversable && !shouldSkipBacklink) traversedRelations.add(field);
	}

	const alias = query.alias ?? {};

	// An alias is kept when it reads a field `*` expands to; one with an invalid `json(...)` reads none
	const readableAliases = Object.keys(alias).filter((aliasKey) => {
		const aliasValue = alias[aliasKey]!;

		if (extractFunctionName(aliasValue) !== 'json') {
			return readableFields.includes(parseFilterKey(aliasValue).fieldName);
		}

		try {
			return readableFields.includes(parseJsonFunction(aliasValue).field);
		} catch {
			return false;
		}
	});

	// Built once, however many wildcards are requested
	const readableKeys = [...readableFields, ...readableAliases];
	const leafFields = readableFields.filter((field) => !traversedRelations.has(field));

	return query.fields.flatMap((fieldKey) => {
		if (fieldKey === '*') return readableKeys;

		if (!fieldKey.startsWith('*.')) return [fieldKey];

		const rest = fieldKey.slice('*.'.length);

		return [
			...Array.from(traversedRelations, (field) => `${field}.${rest}`),
			...leafFields,
			...readableAliases.map((aliasKey) =>
				traversedRelations.has(alias[aliasKey]!) ? `${aliasKey}.${rest}` : aliasKey,
			),
		];
	});
}

function getChildNodePath(nodePath: string, field: string): string {
	return nodePath ? `${nodePath}.${field}` : field;
}
