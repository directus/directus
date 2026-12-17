import { InvalidQueryError } from '@directus/errors';
import type { FieldOverview, Query, Relation } from '@directus/types';
import { getFunctionsForType, getRelationInfo, isCollectionActive, isImplicitRelation } from '@directus/utils';
import { uniq } from 'lodash-es';
import { assertCollectionActiveWithRules } from '../../../permissions/modules/assert-collection-active/assert-collection-active.js';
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
	getGuardedBy,
	resolveCases,
	type ResolvedCase,
} from './resolve-cases.js';
import { type ResolvedFunction, resolvePath } from './resolve-path.js';
import { type ResolvedQuery, resolveQuery } from './resolve-query.js';

type CollectionScope = Record<string, string[]>;

/**
 * One collection's read AST, validated against the schema and read rules.
 * Its properties describe this node only, with nested nodes under `relations`.
 */
export interface ASTNode {
	/** The collection the node reads */
	collection: string;
	/** The columns that identify a row (e.g. primary key) */
	keyColumns: string[];
	/** The columns to select, plus `injected` ones the read needs but the query didn't request (e.g. foreign keys) */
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
	/** True when the read needs the column but the query didn't request it (e.g. a foreign key) */
	injected: boolean;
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

/**
 * A requested field of a node, checked and classified (e.g. `title`, `json(data, a)`, an m2o with its nested nodes).
 */
export type FieldNode =
	| ColumnFieldNode
	| {
			type: ResolvedRelation['type'];
			fieldKey: string;
			relation: Relation;
			nodes: Record<string, ASTNode>;
			guardedBy: number[];
	  };

/** A field read as a column: its classified key, with the cases that grant it */
type ColumnFieldNode = Extract<ClassifiedField, { type: 'field' | 'json' | 'count' }> & { guardedBy: number[] };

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

/** Builds a node and its nested nodes, with its fields in requested order */
export function buildNode(ctx: BuildContext, input: BuildNodeInput): ASTNode {
	const { collection, query } = input;
	const collectionOverview = ctx.schema.collections[collection]!;
	const fieldNodes = walkFields(ctx, input);

	const cases = ctx.rules ? resolveNodeCases(ctx, collection, fieldNodes) : [];

	const node: ASTNode = {
		collection,
		keyColumns: [collectionOverview.primary],
		columns: resolveColumns(ctx, input, fieldNodes),
		relations: [],
		query: resolveQuery(ctx, collection, query, input.nodePath, jsonAliases(fieldNodes)),
		cases,
		outputPaths: [...fieldNodes.map(outputPathOf), ...aggregatePaths(query)],
		aliasMap: { ...query.alias, ...jsonAliases(fieldNodes) },
	};

	for (const fieldNode of fieldNodes) {
		if (isColumnFieldNode(fieldNode)) continue;

		const relation = {
			fieldKey: fieldNode.fieldKey,
			foreignKey: fieldNode.relation.field,
			nodes: fieldNode.nodes,
			guardedBy: fieldNode.guardedBy,
		};

		node.relations.push(
			fieldNode.type === 'a2o'
				? { ...relation, type: 'a2o', collectionField: fieldNode.relation.meta!.one_collection_field! }
				: { ...relation, type: fieldNode.type, collectionField: null },
		);
	}

	return node;
}

/**
 * Turns a node's fields into field nodes, in order: expands wildcards, then reads every key, then builds each relation
 * with its nested nodes. A relation that resolves takes the place of a column under the same key.
 */
function walkFields(ctx: BuildContext, input: BuildNodeInput): FieldNode[] {
	const { keys, relations } = readFields(ctx, input);
	const built = new Map<string, FieldNode | null>();

	// Relations build in order of their first relational key, integer-like names first, which decides the error thrown
	for (const [root, nestedFields] of Object.entries(relations)) {
		built.set(root, buildRelationField(ctx, input, root, nestedFields));
	}

	const fieldNodes: FieldNode[] = [];

	for (const [fieldKey, column] of keys) {
		const fieldNode = built.get(fieldKey) ?? column;

		if (fieldNode) fieldNodes.push(fieldNode);
	}

	return fieldNodes;
}

/**
 * Classifies each expanded key and checks each column as it goes. Returns the keys in order of first appearance, each
 * with its column if requested as one, and the relational keys' nested fields grouped under their root: one list, or one
 * per a2o collection scope.
 */
function readFields(
	ctx: BuildContext,
	input: BuildNodeInput,
): { keys: Map<string, ColumnFieldNode | null>; relations: Record<string, string[] | CollectionScope> } {
	const { collection, query, nodePath } = input;
	const collectionOverview = ctx.schema.collections[collection]!;
	const keys = new Map<string, ColumnFieldNode | null>();
	const relations: Record<string, string[] | CollectionScope> = Object.create(null);

	for (const fieldKey of expandWildcards(ctx, input)) {
		const classified = classifyField(ctx, collection, fieldKey, query.alias);

		switch (classified.type) {
			case 'relational': {
				const { root, scope, rest } = classified;
				if (!keys.has(root)) keys.set(root, null);

				const nestedFields = (relations[root] ??= scope ? { [scope]: [] } : []);

				if (rest !== null) {
					if (scope) {
						if (scope in nestedFields === false) (nestedFields as CollectionScope)[scope] = [];

						(nestedFields as CollectionScope)[scope]!.push(rest);
					} else {
						(nestedFields as string[]).push(rest);
					}
				}

				continue;
			}

			case 'scope': {
				const { root, scope } = classified;
				if (!keys.has(root)) keys.set(root, null);

				if (root in relations === false) {
					relations[root] = { [scope]: [] };
				} else if (scope in relations[root]! === false) {
					(relations[root] as CollectionScope)[scope] = [];
				}

				continue;
			}

			case 'count':
				assertQueryable({ collection, field: classified.counted.field, nodePath }, ctx);

				assertQueryable(
					{ collection: classified.counted.collection, nodePath: joinPath(nodePath, classified.counted.field) },
					ctx,
				);

				break;

			case 'json':
				assertQueryable({ collection, field: classified.field, nodePath }, ctx);
				checkFunction(collectionOverview.fields[classified.field]!, 'json');
				break;

			case 'field':
				assertQueryable({ collection, field: classified.field, nodePath }, ctx);
				if (classified.fn) checkFunction(collectionOverview.fields[classified.field]!, classified.fn);
				break;
		}

		keys.set(fieldKey, { ...classified, guardedBy: [] });
	}

	return { keys, relations };
}

/**
 * Builds a relational field and its nested nodes. Returns null, without an error, for a field that isn't a relation, an
 * implicit `$FOLLOW`, an o2a, and an m2o or o2m whose related collection the user can't read.
 */
function buildRelationField(
	ctx: BuildContext,
	input: BuildNodeInput,
	fieldKey: string,
	nestedFields: string[] | CollectionScope,
): FieldNode | null {
	const { collection, query } = input;
	const fieldName = query.alias && fieldKey in query.alias ? query.alias[fieldKey]! : fieldKey;

	// Implicit $FOLLOW relations are only supported in filters, not as queryable fields
	if (isImplicitRelation(fieldName)) return null;

	const knownRelation = findRelation(ctx.schema, collection, fieldName);
	if (!knownRelation) return null;

	const { relation, relationType, oppositeCollection } = getRelationInfo([knownRelation], collection, fieldName);

	if (!relation || !relationType || relationType === 'o2a') return null;

	if (relationType === 'a2o') return buildA2oField(ctx, input, fieldKey, relation, nestedFields);

	if (!oppositeCollection) return null;

	return buildRelatedField(ctx, input, fieldKey, relation, relationType, oppositeCollection, nestedFields as string[]);
}

/** Builds an m2o or o2m field and its related collection's node */
function buildRelatedField(
	ctx: BuildContext,
	input: BuildNodeInput,
	fieldKey: string,
	relation: Relation,
	relationType: 'm2o' | 'o2m',
	relatedCollection: string,
	nestedFields: string[],
): FieldNode | null {
	const { collection, query, nodePath } = input;
	const field = relationType === 'o2m' ? relation.meta!.one_field! : relation.field;

	// Skip related collections the user can't read
	if (ctx.rules && !ctx.rules.read.has(relatedCollection)) return null;

	assertQueryable({ collection, field, nodePath }, ctx);
	assertCollectionActiveWithRules({ collection: relatedCollection, rules: ctx.rules }, ctx);

	const parent = { relation, type: relationType };

	const node = buildNode(ctx, {
		collection: relatedCollection,
		query: childQuery(ctx, query, fieldKey, parent, nestedFields),
		nodePath: joinPath(nodePath, field),
		parent,
	});

	return { type: relationType, fieldKey, relation, nodes: { [relatedCollection]: node }, guardedBy: [] };
}

/**
 * Builds an a2o field and a node per active, readable allowed collection, requested or not. A collection the query
 * scopes explicitly must be queryable; the others are left out when they are missing, inactive or unreadable.
 */
function buildA2oField(
	ctx: BuildContext,
	input: BuildNodeInput,
	fieldKey: string,
	relation: Relation,
	nestedFields: string[] | CollectionScope,
): FieldNode {
	const { collection, query, nodePath } = input;
	const parent = { relation, type: 'a2o' as const };
	const fieldPath = joinPath(nodePath, relation.field);

	assertQueryable({ collection, field: relation.field, nodePath }, ctx);

	if (!Array.isArray(nestedFields)) {
		for (const scopedCollection of Object.keys(nestedFields)) {
			const scopePath = `${fieldPath}:${scopedCollection}`;

			assertScopeAllowed({ relation, collection: scopedCollection, nodePath: scopePath });
			assertQueryable({ collection: scopedCollection, nodePath: scopePath }, ctx);
		}
	}

	const allowedCollections = relation.meta!.one_allowed_collections!.filter(
		(allowed) =>
			isCollectionActive(ctx.schema.collections[allowed]) && (ctx.rules === null || ctx.rules.read.has(allowed)),
	);

	// TODO an a2o node with no requested fields collapses using the parent's primary key name (strip-rows.ts), so
	// it's `undefined` when the two collections name their primary keys differently
	const nodes: Record<string, ASTNode> = {};

	for (const scopedCollection of allowedCollections) {
		const fields = Array.isArray(nestedFields) ? nestedFields : nestedFields[scopedCollection] || [];

		nodes[scopedCollection] = buildNode(ctx, {
			collection: scopedCollection,
			query: childQuery(ctx, query, `${fieldKey}:${scopedCollection}`, parent, fields),
			nodePath: `${fieldPath}:${scopedCollection}`,
			parent,
		});
	}

	return { type: 'a2o', fieldKey, relation, nodes, guardedBy: [] };
}

/**
 * Resolves the node's cases and sets `guardedBy` on each field node. Throws if a rule the SQL needs doesn't resolve.
 */
export function resolveNodeCases(ctx: BuildContext, collection: string, fieldNodes: FieldNode[]): ResolvedCase[] {
	// Aliases and functions can name the same field more than once
	const access = resolveCases(ctx, collection, uniq(fieldNodes.map(getFieldName)));

	assertCasesResolve(collection, access.cases);

	for (const fieldNode of fieldNodes) {
		fieldNode.guardedBy = getGuardedBy(access, collection, getFieldName(fieldNode));

		for (const index of fieldNode.guardedBy) {
			assertCaseResolves(collection, access.cases[index]!);
		}
	}

	return access.cases;
}

/**
 * The columns a node selects, in order: its fields and relation keys, the o2m foreign key and sort field, then the
 * primary key.
 */
export function resolveColumns(
	ctx: BuildContext,
	input: Pick<BuildNodeInput, 'collection' | 'query' | 'parent'>,
	fieldNodes: FieldNode[],
): ResolvedColumn[] {
	const { collection, query } = input;
	const collectionOverview = ctx.schema.collections[collection]!;
	const columns = new Map<string, ResolvedColumn>();

	const inject = (field: string) => {
		if (columns.has(field)) return;

		columns.set(field, {
			fieldKey: field,
			field: collectionOverview.fields[field]!,
			fn: null,
			as: field,
			injected: true,
			guardedBy: [],
		});
	};

	for (const fieldNode of fieldNodes) {
		if (isColumnFieldNode(fieldNode)) {
			// A requested field takes the place of a key an earlier relation injected
			if (columns.has(fieldNode.fieldKey) && !columns.get(fieldNode.fieldKey)!.injected) continue;

			const info = collectionOverview.fields[fieldNode.field];

			if (!info) continue;

			columns.set(fieldNode.fieldKey, {
				fieldKey: fieldNode.fieldKey,
				field: info,
				fn: resolveColumnFunction(ctx, collection, fieldNode),
				as: fieldNode.resultKey,
				injected: false,
				guardedBy: fieldNode.guardedBy,
			});

			continue;
		}

		if (fieldNode.type === 'm2o') inject(fieldNode.relation.field);

		if (fieldNode.type === 'a2o') {
			inject(fieldNode.relation.field);
			inject(fieldNode.relation.meta!.one_collection_field!);
		}
	}

	if (input.parent?.type === 'o2m') {
		const { relation } = input.parent;
		inject(relation.field);
		if (relation.meta?.sort_field) inject(relation.meta.sort_field);
	}

	const isAggregate = !!(query.group || (query.aggregate && Object.keys(query.aggregate).length > 0));

	if (!isAggregate) inject(collectionOverview.primary);

	return [...columns.values()];
}

function resolveColumnFunction(
	ctx: BuildContext,
	collection: string,
	fieldNode: ColumnFieldNode,
): ResolvedFunction | null {
	switch (fieldNode.type) {
		case 'json':
			return { kind: 'json', path: fieldNode.path };
		case 'count':
			// A selected count(o2m) resolves its hop like a user path, so it reads under the counted collection's cases
			return resolvePath(ctx, collection, [fieldNode.name], 'user', '').fn;
		case 'field':
			return fieldNode.fn ? { kind: 'column', name: fieldNode.fn } : null;
	}
}

/**
 * Expands wildcards against the read rules. `*` becomes the allowed fields, then the aliases of allowed fields. `*.rest`
 * becomes each traversable relational field with the rest of the path, then the other allowed fields, then the aliases,
 * an alias of a relational field taking the rest of the path. Allowed fields are in rule order, keeping only the
 * traversable relations. When no rule allows a field, nothing is read, wildcard or not.
 */
function expandWildcards(ctx: BuildContext, input: BuildNodeInput): string[] {
	const { collection, query, parent } = input;
	const fieldsInCollection = Object.keys(ctx.schema.collections[collection]!.fields);
	const allowed = getAllowedFields(ctx, collection);

	let allowedFields: string[] = allowed === null ? fieldsInCollection : [...allowed];

	if (allowedFields.length === 0) return [];

	if (allowedFields.includes('*')) allowedFields = fieldsInCollection;

	allowedFields = allowedFields.filter((fieldKey) => {
		const relation = findRelation(ctx.schema, collection, fieldKey);

		if (!relation || (relation.collection === collection && relation.field === fieldKey)) return true;

		return isRelationTraversable(ctx.schema, collection, fieldKey, relation);
	});

	const alias = query.alias ?? {};
	const aliases = Object.keys(alias);

	return query.fields.flatMap((fieldKey) => {
		if (fieldKey === '*') {
			return [...allowedFields, ...aliases.filter((aliasKey) => isAllowedAlias(alias[aliasKey]!, allowedFields))];
		}

		if (!fieldKey.includes('.') || fieldKey.split('.')[0] !== '*') return [fieldKey];

		const rest = fieldKey.split('.').slice(1).join('.');

		const relationalFields = allowedFields.filter((field) => {
			const relation = findRelation(ctx.schema, collection, field);

			if (!relation || (query.backlink === false && relation === parent?.relation)) return false;

			return isRelationTraversable(ctx.schema, collection, field, relation);
		});

		return [
			...relationalFields.map((field) => `${field}.${rest}`),
			...allowedFields.filter((field) => !relationalFields.includes(field)),
			...aliases.map((aliasKey) => (relationalFields.includes(alias[aliasKey]!) ? `${aliasKey}.${rest}` : aliasKey)),
		];
	});
}

/** Whether an alias reads an allowed field. An alias with an invalid `json(...)` reads none */
function isAllowedAlias(aliasValue: string, allowedFields: string[]): boolean {
	if (extractFunctionName(aliasValue) === 'json') {
		try {
			return allowedFields.includes(parseJsonFunction(aliasValue).field);
		} catch {
			return false;
		}
	}

	return allowedFields.includes(parseFilterKey(aliasValue).fieldName);
}

function outputPathOf(fieldNode: FieldNode): string[] {
	return [isColumnFieldNode(fieldNode) ? fieldNode.resultKey : fieldNode.fieldKey];
}

function isColumnFieldNode(fieldNode: FieldNode): fieldNode is ColumnFieldNode {
	return fieldNode.type === 'field' || fieldNode.type === 'json' || fieldNode.type === 'count';
}

/** Aggregate rows hold only the requested functions, so each is kept whole, even an empty one */
function aggregatePaths(query: Query): string[][] {
	return Object.keys(query.aggregate ?? {}).map((fn) => [fn]);
}

/** Generated names of the selected json columns, so a sort can refer to them */
function jsonAliases(fieldNodes: FieldNode[]): Record<string, string> {
	const aliases: Record<string, string> = {};

	for (const fieldNode of fieldNodes) {
		if (fieldNode.type === 'json') {
			aliases[applyFunctionToColumnName(fieldNode.fieldKey)] = fieldNode.name;
		}
	}

	return aliases;
}

function checkFunction(info: FieldOverview, functionName: string): void {
	if (!(getFunctionsForType(info.type) as string[]).includes(functionName)) {
		throw new InvalidQueryError({ reason: `Invalid function specified "${functionName}"` });
	}
}

function joinPath(nodePath: string, field: string): string {
	return nodePath ? `${nodePath}.${field}` : field;
}

/** The field a field node reads, without its alias or function */
function getFieldName(fieldNode: FieldNode): string {
	switch (fieldNode.type) {
		case 'o2m':
			return fieldNode.relation.meta!.one_field!;
		case 'a2o':
		case 'm2o':
			return fieldNode.relation.field;
		default:
			return fieldNode.field;
	}
}
