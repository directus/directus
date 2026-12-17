import { REGEX_BETWEEN_PARENS } from '@directus/constants';
import { InvalidQueryError } from '@directus/errors';
import type { FieldOverview, Query, Relation } from '@directus/types';
import {
	getFunctionsForType,
	getRelationInfo,
	isCollectionActive,
	isImplicitRelation,
	parseFilterFunctionPath,
} from '@directus/utils';
import { isEmpty, uniq } from 'lodash-es';
import { assertCollectionActiveWithRules } from '../../../permissions/modules/assert-collection-active/assert-collection-active.js';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../../permissions/utils/create-error.js';
import { applyFunctionToColumnName } from '../../../utils/apply-function-to-column-name.js';
import { extractFunctionName } from '../../../utils/extract-function-name.js';
import { parseFilterKey } from '../../../utils/parse-filter-key.js';
import { splitFieldPath } from '../../../utils/split-field-path.js';
import { parseJsonFunction } from '../../helpers/fn/json/parse-function.js';
import type { BuildContext } from '../build-ast.js';
import { findRelation } from './find-relation.js';
import { getAllowedFields } from './get-allowed-fields.js';
import { getDeepQuery } from './get-deep-query.js';
import { isRelationTraversable } from './is-relation-traversable.js';
import {
	assertCaseResolves,
	assertCasesResolve,
	getGuardedBy,
	resolveCases,
	type ResolvedCase,
} from './resolve-cases.js';
import { type ResolvedFunction, resolvePath } from './resolve-path.js';
import { type ResolvedQuery, resolveQuery } from './resolve-query.js';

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
	| { type: 'field'; name: string; fieldKey: string; guardedBy: number[] }
	| { type: 'functionField'; name: string; fieldKey: string; guardedBy: number[] }
	| {
			type: 'm2o' | 'o2m' | 'a2o';
			fieldKey: string;
			relation: Relation;
			nodes: Record<string, ASTNode>;
			guardedBy: number[];
	  };

export interface BuildNodeInput {
	/** The collection the node reads */
	collection: string;
	/** The node's query, with `fields` always set */
	query: Query & { fields: string[] };
	/** The node's full path, by field name rather than alias (e.g. `''` for the root, `author.comments`, `item:pages`) */
	nodePath: string;
	/** How the node was reached, if it's nested */
	parent?: { relation: Relation; type: 'm2o' | 'o2m' | 'a2o' };
}

type CollectionScope = Record<string, string[]>;

/** Builds a node and its nested nodes, walking its fields once, in order */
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
		outputPaths: [...fieldNodes.map((fieldNode) => outputPathOf(fieldNode, query)), ...aggregatePaths(query)],
		aliasMap: { ...query.alias, ...jsonAliases(fieldNodes) },
	};

	for (const fieldNode of fieldNodes) {
		if (fieldNode.type === 'field' || fieldNode.type === 'functionField') continue;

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
 * Turns a node's fields into field nodes, in order: expands wildcards, checks and classifies each field, and builds the
 * nested nodes of each relation.
 */
function walkFields(ctx: BuildContext, input: BuildNodeInput): FieldNode[] {
	const { collection, query, nodePath } = input;
	const collectionOverview = ctx.schema.collections[collection]!;
	const alias = query.alias;
	const deep: Record<string, any> = query.deep ?? {};
	const backlink = query.backlink !== false;
	const fields = expandWildcards(ctx, input);

	const fieldNodes: FieldNode[] = [];
	const relationalStructure: Record<string, string[] | CollectionScope> = Object.create(null);
	const rootFieldIndex = new Map<string, number>();

	const trackRootFieldOrder = (key: string): number => {
		let index = rootFieldIndex.get(key);

		if (index === undefined) {
			index = rootFieldIndex.size;
			rootFieldIndex.set(key, index);
		}

		return index;
	};

	for (const fieldKey of fields) {
		let name = fieldKey;

		if (alias && name in alias) {
			name = alias[fieldKey]!;
		}

		name = parseFilterFunctionPath(name);

		const isFunctionCall = name.includes('(') && name.includes(')');

		if (isFunctionCall) {
			const functionName = name.split('(')[0]!;
			const columnName = name.match(REGEX_BETWEEN_PARENS)![1]!;
			const foundField = collectionOverview.fields[columnName];

			if (functionName === 'count' && foundField && foundField.type === 'alias') {
				const foundRelation = ctx.schema.relations.find(
					(relation) => relation.related_collection === collection && relation.meta?.one_field === columnName,
				);

				if (foundRelation) {
					checkField(ctx, collection, columnName, nodePath);
					assertCollectionActiveWithRules({ collection: foundRelation.collection, rules: ctx.rules }, ctx);

					if (ctx.rules && !ctx.rules.read.has(foundRelation.collection)) {
						throw createCollectionForbiddenError(joinPath(nodePath, columnName), foundRelation.collection);
					}

					fieldNodes[trackRootFieldOrder(fieldKey)] = {
						type: 'functionField',
						name,
						fieldKey,
						guardedBy: [],
					};

					continue;
				}
			}

			if (functionName === 'json') {
				const { field } = parseJsonFunction(name);
				checkField(ctx, collection, field, nodePath);
				checkFunction(collectionOverview.fields[field]!, 'json');

				fieldNodes[trackRootFieldOrder(fieldKey)] = {
					type: 'functionField',
					name,
					fieldKey,
					guardedBy: [],
				};

				continue;
			}
		}

		const isRelationalFunctionCall = isFunctionCall && name.includes('.') && name.indexOf('.') < name.indexOf('(');

		const isRelational =
			(!isFunctionCall || isRelationalFunctionCall) && (name.includes('.') || isO2MField(ctx, collection, name));

		if (isRelational) {
			const parts = splitFieldPath(isFunctionCall ? name : fieldKey);

			let rootField = parts[0]!;
			let collectionScope: string | null = null;

			if (rootField.includes(':')) {
				const [key, scope] = rootField.split(':');
				rootField = key!;
				collectionScope = scope!;
			}

			trackRootFieldOrder(rootField);

			if (rootField in relationalStructure === false) {
				relationalStructure[rootField] = collectionScope ? { [collectionScope]: [] } : [];
			}

			if (parts.length > 1) {
				const childKey = parts.slice(1).join('.');

				if (collectionScope) {
					if (collectionScope in relationalStructure[rootField]! === false) {
						(relationalStructure[rootField] as CollectionScope)[collectionScope] = [];
					}

					(relationalStructure[rootField] as CollectionScope)[collectionScope]!.push(childKey);
				} else {
					(relationalStructure[rootField] as string[]).push(childKey);
				}
			}

			continue;
		}

		if (name.includes(':')) {
			const [key, scope] = name.split(':') as [string, string];

			trackRootFieldOrder(key);

			if (key in relationalStructure === false) {
				relationalStructure[key] = { [scope]: [] };
			} else if (scope in (relationalStructure[key] as CollectionScope) === false) {
				(relationalStructure[key] as CollectionScope)[scope] = [];
			}

			continue;
		}

		const { fieldName, functionName } = parseFilterKey(name);
		checkField(ctx, collection, fieldName, nodePath);
		if (functionName) checkFunction(collectionOverview.fields[fieldName]!, functionName);

		fieldNodes[trackRootFieldOrder(fieldKey)] = { type: 'field', name, fieldKey, guardedBy: [] };
	}

	for (const [fieldKey, nestedFields] of Object.entries(relationalStructure)) {
		const fieldName = alias && fieldKey in alias ? alias[fieldKey]! : fieldKey;

		// Implicit $FOLLOW relations are only supported in filters, not as queryable fields
		if (isImplicitRelation(fieldName)) continue;

		const knownRelation = findRelation(ctx.schema, collection, fieldName);
		if (!knownRelation) continue;

		const {
			relation,
			relationType,
			oppositeCollection: relatedCollection,
		} = getRelationInfo([knownRelation], collection, fieldName);

		if (!relation || !relationType || relationType === 'o2a') continue;

		const childPath = joinPath(nodePath, relationType === 'o2m' ? relation.meta!.one_field! : relation.field);

		if (relationType === 'a2o') {
			if (!Array.isArray(nestedFields)) {
				for (const scopedCollection of Object.keys(nestedFields)) {
					if (scopedCollection in ctx.schema.collections === false) continue;
					assertCollectionActiveWithRules({ collection: scopedCollection, rules: ctx.rules }, ctx);
				}
			}

			const allowedCollections = relation.meta!.one_allowed_collections!.filter(
				(allowed) =>
					isCollectionActive(ctx.schema.collections[allowed]) && (ctx.rules === null || ctx.rules.read.has(allowed)),
			);

			checkField(ctx, collection, relation.field, nodePath);

			// TODO an a2o node with no requested fields collapses using the parent's primary key name (strip-rows.ts), so
			// it's `undefined` when the two collections name their primary keys differently
			const nodes: Record<string, ASTNode> = {};

			for (const scopedCollection of allowedCollections) {
				const collectionDeep = deep[`${fieldKey}:${scopedCollection}`];
				const childQuery = getDeepQuery(collectionDeep || {});

				nodes[scopedCollection] = buildNode(ctx, {
					collection: scopedCollection,
					query: {
						...childQuery,
						alias: isEmpty(childQuery['alias']) ? {} : childQuery['alias'],
						fields: Array.isArray(nestedFields) ? nestedFields : nestedFields[scopedCollection] || [],
						deep: collectionDeep,
						backlink,
					},
					nodePath: `${childPath}:${scopedCollection}`,
					parent: { relation, type: 'a2o' },
				});
			}

			fieldNodes[trackRootFieldOrder(fieldKey)] = { type: 'a2o', fieldKey, relation, nodes, guardedBy: [] };
			continue;
		}

		if (!relatedCollection) continue;

		// Skip related collections the user can't read
		if (ctx.rules && !ctx.rules.read.has(relatedCollection)) continue;

		checkField(ctx, collection, relationType === 'o2m' ? relation.meta!.one_field! : relation.field, nodePath);
		assertCollectionActiveWithRules({ collection: relatedCollection, rules: ctx.rules }, ctx);

		const childDeep = deep[fieldKey] || {};
		const childQuery: Query = getDeepQuery(childDeep);

		if (relationType === 'o2m' && !childQuery.sort) {
			childQuery.sort = getDefaultSort(ctx, relation.collection, { relation });
		}

		if (relationType === 'o2m' && childQuery.group && childQuery.group[0] !== relation.field) {
			// Group by the foreign key first so grouped rows can be nested under their parent
			childQuery.group.unshift(relation.field);
		}

		const node = buildNode(ctx, {
			collection: relatedCollection,
			query: { ...childQuery, fields: nestedFields as string[], deep: childDeep, backlink },
			nodePath: childPath,
			parent: { relation, type: relationType },
		});

		fieldNodes[trackRootFieldOrder(fieldKey)] = {
			type: relationType,
			fieldKey,
			relation,
			nodes: { [relatedCollection]: node },
			guardedBy: [],
		};
	}

	// Drop plain fields that are also requested as relations
	const nestedKeys = new Set(
		fieldNodes.filter((fieldNode) => fieldNode.type !== 'field').map((fieldNode) => fieldNode.fieldKey),
	);

	return fieldNodes.filter((fieldNode) => fieldNode.type !== 'field' || !nestedKeys.has(fieldNode.fieldKey));
}

/**
 * Resolves the node's cases and sets `guardedBy` on each field node. Throws if a rule the SQL needs doesn't resolve.
 */
export function resolveNodeCases(ctx: BuildContext, collection: string, fieldNodes: FieldNode[]): ResolvedCase[] {
	// Aliases and functions can name the same field more than once
	const access = resolveCases(ctx, collection, uniq(fieldNodes.map(getUnaliasedFieldKey)));

	assertCasesResolve(collection, access.cases);

	for (const fieldNode of fieldNodes) {
		fieldNode.guardedBy = getGuardedBy(access, collection, getUnaliasedFieldKey(fieldNode));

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
		if (fieldNode.type === 'field' || fieldNode.type === 'functionField') {
			// A requested field takes the place of a key an earlier relation injected
			if (columns.has(fieldNode.fieldKey) && !columns.get(fieldNode.fieldKey)!.injected) continue;

			const isJson = fieldNode.type === 'functionField' && extractFunctionName(fieldNode.name) === 'json';
			const { fieldName, functionName } = parseFilterKey(fieldNode.name);
			const json = isJson ? parseJsonFunction(fieldNode.name) : null;
			const info = collectionOverview.fields[json ? json.field : fieldName];

			if (!info) continue;

			columns.set(fieldNode.fieldKey, {
				fieldKey: fieldNode.fieldKey,
				field: info,
				fn: resolveColumnFunction(ctx, collection, fieldNode, functionName, json),
				as: getResultKey(fieldNode.fieldKey, query),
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
	fieldNode: Extract<FieldNode, { type: 'field' | 'functionField' }>,
	functionName: string | undefined,
	json: { path: string } | null,
): ResolvedFunction | null {
	if (json) return { kind: 'json', path: json.path };
	if (!functionName) return null;

	// A selected count(o2m) resolves its hop like a user path, so it reads under the counted collection's cases
	if (fieldNode.type === 'functionField') return resolvePath(ctx, collection, [fieldNode.name], 'user', '').fn;

	return { kind: 'column', name: functionName };
}

/**
 * The default sort: the relation's sort field, else the collection's sort field, else its primary key. Falls back to
 * the first allowed field when that one isn't allowed, and uses the first group field when grouping.
 */
export function getDefaultSort(
	ctx: BuildContext,
	collection: string,
	{ relation, group }: { relation?: Relation; group?: string[] | null | undefined },
): string[] | null {
	const collectionOverview = ctx.schema.collections[collection]!;
	let sortField: string | null = collectionOverview.sortField ?? collectionOverview.primary;

	if (relation?.meta?.sort_field) sortField = relation.meta.sort_field;

	const allowedFields = getAllowedFields(ctx, collection);

	if (allowedFields) {
		if (allowedFields.size === 0) {
			sortField = null;
		} else if (!allowedFields.has('*') && !allowedFields.has(sortField)) {
			sortField = allowedFields.values().next().value!;
		}
	}

	if (group?.[0]) sortField = group[0];

	return sortField ? [sortField] : null;
}

/**
 * Expands wildcards: `*` becomes the allowed fields and aliases, and `*.*` becomes each traversable relation with the
 * rest of the path, followed by the other allowed fields and aliases.
 */
function expandWildcards(ctx: BuildContext, input: BuildNodeInput): string[] {
	const { collection, query, parent } = input;
	const fields = [...query.fields];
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

	for (let index = 0; index < fields.length; index++) {
		const fieldKey = fields[index]!;

		if (fieldKey.includes('*') === false) continue;

		if (fieldKey === '*') {
			const aliases = Object.keys(query.alias ?? {});

			if (allowedFields.includes('*')) {
				fields.splice(index, 1, ...fieldsInCollection, ...aliases);
			} else {
				const allowedAliases = aliases.filter((aliasKey) => {
					const aliasValue = query.alias![aliasKey]!;

					if (extractFunctionName(aliasValue) === 'json') {
						try {
							return allowedFields.includes(parseJsonFunction(aliasValue).field);
						} catch {
							return false;
						}
					}

					return allowedFields.includes(parseFilterKey(aliasValue).fieldName);
				});

				fields.splice(index, 1, ...allowedFields, ...allowedAliases);
			}
		}

		if (fieldKey.includes('.') && fieldKey.split('.')[0] === '*') {
			const parts = fieldKey.split('.');
			const rest = parts.slice(1).join('.');

			let relationalFields: string[] = [];

			if (allowedFields.includes('*')) {
				relationalFields = ctx.schema.relations.reduce<string[]>((acc, relation) => {
					if (relation.collection === collection && !acc.includes(relation.field)) acc.push(relation.field);

					if (relation.related_collection === collection && !acc.includes(relation.meta!.one_field!)) {
						acc.push(relation.meta!.one_field!);
					}

					return acc;
				}, []);
			} else {
				relationalFields = allowedFields.filter((field) => findRelation(ctx.schema, collection, field) !== undefined);
			}

			relationalFields = relationalFields.filter((relationField) => {
				const relation = findRelation(ctx.schema, collection, relationField);

				if (query.backlink === false && relation === parent?.relation) return false;

				return isRelationTraversable(ctx.schema, collection, relationField, relation);
			});

			const nonRelationalFields = allowedFields.filter((field) => relationalFields.includes(field) === false);

			const aliasFields = Object.keys(query.alias ?? {}).map((aliasKey) =>
				relationalFields.includes(query.alias![aliasKey]!) ? `${aliasKey}.${rest}` : aliasKey,
			);

			fields.splice(
				index,
				1,
				...relationalFields.map((relationalField) => `${relationalField}.${rest}`),
				...nonRelationalFields,
				...aliasFields,
			);
		}
	}

	return fields;
}

/** A requested field's key in the result: an alias as written, any other key with its function applied */
function getResultKey(fieldKey: string, query: Query): string {
	return query.alias && fieldKey in query.alias ? fieldKey : applyFunctionToColumnName(fieldKey);
}

function outputPathOf(fieldNode: FieldNode, query: Query): string[] {
	if (fieldNode.type === 'field' || fieldNode.type === 'functionField')
		return [getResultKey(fieldNode.fieldKey, query)];
	return [fieldNode.fieldKey];
}

/** Aggregate rows hold only the requested functions, so each is kept whole, even an empty one */
function aggregatePaths(query: Query): string[][] {
	return Object.keys(query.aggregate ?? {}).map((fn) => [fn]);
}

/** Generated names of the selected json columns, so a sort can refer to them */
function jsonAliases(fieldNodes: FieldNode[]): Record<string, string> {
	const aliases: Record<string, string> = {};

	for (const fieldNode of fieldNodes) {
		if (fieldNode.type === 'functionField' && extractFunctionName(fieldNode.name) === 'json') {
			aliases[applyFunctionToColumnName(fieldNode.fieldKey)] = fieldNode.name;
		}
	}

	return aliases;
}

function isO2MField(ctx: BuildContext, collection: string, field: string): boolean {
	const relation = findRelation(ctx.schema, collection, field);
	return !!relation && relation.related_collection === collection && relation.meta?.one_field === field;
}

/** Checks that a field exists, then that the read rules allow it */
function checkField(ctx: BuildContext, collection: string, field: string, nodePath: string): void {
	if (!ctx.schema.collections[collection]!.fields[field]) {
		throw createFieldsForbiddenError(nodePath, collection, [field]);
	}

	const allowed = getAllowedFields(ctx, collection);

	if (allowed && !allowed.has('*') && !allowed.has(field)) {
		throw createFieldsForbiddenError(nodePath, collection, [field]);
	}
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
function getUnaliasedFieldKey(fieldNode: FieldNode): string {
	switch (fieldNode.type) {
		case 'o2m':
			return fieldNode.relation.meta!.one_field!;
		case 'a2o':
		case 'm2o':
			return fieldNode.relation.field;
		case 'field':
			return parseFilterKey(fieldNode.name).fieldName;
		case 'functionField':
			return extractFunctionName(fieldNode.name) === 'json'
				? parseJsonFunction(fieldNode.name).field
				: parseFilterKey(fieldNode.name).fieldName;
	}
}
