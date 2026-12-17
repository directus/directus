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
	/** What each row keeps, in output order: the requested fields, then the query's aggregate functions */
	output: ResolvedOutput[];
	/**
	 * What each alias stands for, so `PayloadService` can process its values: the field for a query `alias`, the
	 * expression for a `json(...)` column (e.g. `headline` → `title`, `data_a_json` → `json(data, a)`)
	 */
	aliasMap: Record<string, string>;
}

export interface ResolvedOutput {
	/** `aggregate` is one of the query's aggregate functions, with or without a field */
	kind: 'field' | 'function' | 'm2o' | 'o2m' | 'a2o' | 'aggregate';
	fieldKey: string;
	/** The field name with alias and function parsed out; a2o nodes keep fields by it */
	name: string;
	/** Set for a plain field requested through `alias`; always false for other kinds */
	aliased: boolean;
}

export interface ResolvedColumn {
	fieldKey: string;
	/** Where the value lands in the output row: the field key */
	outputPath: string[];
	/** The schema overview of the field this column selects */
	field: FieldOverview;
	/** The function (e.g. `year`, a json path, `count(o2m)`) to apply to the field, if any */
	fn: ResolvedFunction | null;
	/** The field key comes from `alias` */
	aliased: boolean;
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

/** A field as the walk finds it, before its node is resolved. CSV export builds its headings from these. */
export type FieldTreeNode =
	| { type: 'field'; name: string; fieldKey: string; aliased: boolean; guardedBy: number[] }
	| { type: 'functionField'; name: string; fieldKey: string; guardedBy: number[] }
	| { type: 'm2o' | 'o2m'; fieldKey: string; relation: Relation; children: FieldTreeNode[]; guardedBy: number[] }
	| {
			type: 'a2o';
			fieldKey: string;
			relation: Relation;
			children: Record<string, FieldTreeNode[]>;
			guardedBy: number[];
	  };

export interface BuildNodeInput {
	collection: string;
	fields: string[];
	/** The node's query; `alias` and `backlink` are read from it */
	query: Query;
	deep: Record<string, any>;
	backlink: boolean | undefined;
	/** The node's path for error messages, using real field names and `field:collection` for a2o */
	at: string;
	/** The relation the node was reached through */
	parentRelation?: Relation;
	/** Set when the node is the related side of an o2m */
	o2m?: Relation;
}

type CollectionScope = Record<string, string[]>;

/**
 * Walks a node's fields once, in order: expands wildcards, checks each field and builds its children. Returns the
 * resolved node along with its field nodes.
 */
export function buildNode(ctx: BuildContext, input: BuildNodeInput): { node: ASTNode; children: FieldTreeNode[] } {
	const { collection, query } = input;
	const collectionOverview = ctx.schema.collections[collection]!;

	const { children: fieldNodes, nodes } = walkFields(ctx, input, {
		check: true,
		descend: (childInput) => buildNode(ctx, childInput),
	});

	const cases = ctx.rules ? resolveNodeCases(ctx, collection, fieldNodes) : [];

	const node: ASTNode = {
		collection,
		keyColumns: [collectionOverview.primary],
		columns: resolveColumns(ctx, input, fieldNodes),
		relations: [],
		query: resolveQuery(ctx, collection, query, input.at, jsonAliases(fieldNodes)),
		cases,
		output: [...fieldNodes.map(outputOf), ...aggregateOutput(query)],
		aliasMap: { ...query.alias, ...jsonAliases(fieldNodes) },
	};

	for (const child of fieldNodes) {
		if (child.type === 'field' || child.type === 'functionField') continue;

		const relation = {
			fieldKey: child.fieldKey,
			foreignKey: child.relation.field,
			nodes: nodes.get(child)!,
			guardedBy: child.guardedBy,
		};

		node.relations.push(
			child.type === 'a2o'
				? { ...relation, type: 'a2o', collectionField: child.relation.meta!.one_collection_field! }
				: { ...relation, type: child.type, collectionField: null },
		);
	}

	return { node, children: fieldNodes };
}

/**
 * Builds the field tree for the CSV export headings. Wildcards are expanded and relations pruned by the rules, but
 * fields aren't checked. Only throws for an inactive a2o collection scoped by name.
 */
export function buildFieldTree(
	ctx: BuildContext,
	input: { collection: string; fields: string[] | null; query: Query },
): FieldTreeNode[] {
	const { collection, fields, query } = input;

	if (!fields) return [];

	const walk = (levelInput: BuildNodeInput): FieldTreeNode[] =>
		walkFields(ctx, levelInput, {
			check: false,
			descend: (childInput) => ({ children: walk(childInput), node: null }),
		}).children;

	return walk({ collection, fields, query, deep: {}, backlink: query.backlink, at: '' });
}

/**
 * Turns a node's fields into field nodes, in order: expands wildcards, classifies each field and builds nested nodes
 * with `descend`. `check: false` skips the existence, permission, function and inactive-collection checks, except on a
 * scoped a2o collection.
 */
function walkFields(
	ctx: BuildContext,
	input: BuildNodeInput,
	options: {
		check: boolean;
		descend: (input: BuildNodeInput) => { children: FieldTreeNode[]; node: ASTNode | null };
	},
): { children: FieldTreeNode[]; nodes: Map<FieldTreeNode, Record<string, ASTNode>> } {
	const { check, descend } = options;
	const { collection, query, at } = input;
	const collectionOverview = ctx.schema.collections[collection]!;
	const alias = query.alias;
	const fields = expandWildcards(ctx, input);

	const children: FieldTreeNode[] = [];
	const nodes = new Map<FieldTreeNode, Record<string, ASTNode>>();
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
		let isAlias = false;
		let name = fieldKey;

		if (alias && name in alias) {
			isAlias = true;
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
					if (check) {
						checkField(ctx, collection, columnName, at);

						const countPath = joinPath(at, columnName);
						assertCollectionActiveWithRules({ collection: foundRelation.collection, rules: ctx.rules }, ctx);

						if (ctx.rules && !ctx.rules.read.has(foundRelation.collection)) {
							throw createCollectionForbiddenError(countPath, foundRelation.collection);
						}
					}

					children[trackRootFieldOrder(fieldKey)] = {
						type: 'functionField',
						name,
						fieldKey,
						guardedBy: [],
					};

					continue;
				}
			}

			if (functionName === 'json') {
				if (check) {
					const { field } = parseJsonFunction(name);
					checkField(ctx, collection, field, at);
					checkFunction(collectionOverview.fields[field]!, 'json');
				}

				children[trackRootFieldOrder(fieldKey)] = {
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

		if (check) {
			const { fieldName, functionName } = parseFilterKey(name);
			checkField(ctx, collection, fieldName, at);
			if (functionName) checkFunction(collectionOverview.fields[fieldName]!, functionName);
		}

		children[trackRootFieldOrder(fieldKey)] = { type: 'field', name, fieldKey, guardedBy: [], aliased: isAlias };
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

		const childPath = joinPath(at, relationType === 'o2m' ? relation.meta!.one_field! : relation.field);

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

			if (check) checkField(ctx, collection, relation.field, at);

			const child: FieldTreeNode = { type: 'a2o', fieldKey, relation, children: {}, guardedBy: [] };

			// TODO a2o nodes keep fields by name rather than field key, so aliased fields on a2o children are dropped
			// TODO an a2o node with no requested fields collapses using the parent's primary key name (strip-rows.ts), so
			// it's `undefined` when the two collections name their primary keys differently
			const childNodes: Record<string, ASTNode> = {};

			for (const scopedCollection of allowedCollections) {
				const collectionDeep = input.deep?.[`${fieldKey}:${scopedCollection}`];
				const childQuery = getDeepQuery(collectionDeep || {});

				const built = descend({
					collection: scopedCollection,
					fields: Array.isArray(nestedFields) ? nestedFields : nestedFields[scopedCollection] || [],
					query: { ...childQuery, alias: isEmpty(childQuery['alias']) ? {} : childQuery['alias'] },
					deep: collectionDeep,
					backlink: input.backlink,
					at: `${childPath}:${scopedCollection}`,
					parentRelation: relation,
				});

				child.children[scopedCollection] = built.children;
				if (built.node) childNodes[scopedCollection] = built.node;
			}

			children[trackRootFieldOrder(fieldKey)] = child;
			nodes.set(child, childNodes);
			continue;
		}

		if (!relatedCollection) continue;

		// Skip related collections the user can't read
		if (ctx.rules && !ctx.rules.read.has(relatedCollection)) continue;

		if (check) {
			checkField(ctx, collection, relationType === 'o2m' ? relation.meta!.one_field! : relation.field, at);
			assertCollectionActiveWithRules({ collection: relatedCollection, rules: ctx.rules }, ctx);
		}

		const childQuery: Query = getDeepQuery(input.deep?.[fieldKey] || {});

		if (relationType === 'o2m' && !childQuery.sort) {
			childQuery.sort = getDefaultSort(ctx, relation.collection, { relation });
		}

		if (relationType === 'o2m' && childQuery.group && childQuery.group[0] !== relation.field) {
			// Group by the foreign key first so grouped rows can be nested under their parent
			childQuery.group.unshift(relation.field);
		}

		const built = descend({
			collection: relatedCollection,
			fields: nestedFields as string[],
			query: childQuery,
			deep: input.deep?.[fieldKey] || {},
			backlink: input.backlink,
			at: childPath,
			parentRelation: relation,
			...(relationType === 'o2m' && { o2m: relation }),
		});

		const child: FieldTreeNode = { type: relationType, fieldKey, relation, children: built.children, guardedBy: [] };

		children[trackRootFieldOrder(fieldKey)] = child;
		if (built.node) nodes.set(child, { [relatedCollection]: built.node });
	}

	// Drop plain fields that are also requested as relations
	const nestedKeys = new Set(children.filter((child) => child.type !== 'field').map((child) => child.fieldKey));

	return {
		children: children.filter((child) => child.type !== 'field' || !nestedKeys.has(child.fieldKey)),
		nodes,
	};
}

/**
 * Resolves the node's cases and sets `guardedBy` on each field node. Throws if a rule the SQL needs doesn't resolve.
 */
export function resolveNodeCases(ctx: BuildContext, collection: string, children: FieldTreeNode[]): ResolvedCase[] {
	// Aliases and functions can name the same field more than once
	const access = resolveCases(ctx, collection, uniq(children.map(getUnaliasedFieldKey)));

	assertCasesResolve(collection, access.cases);

	for (const child of children) {
		child.guardedBy = getGuardedBy(access, collection, getUnaliasedFieldKey(child));

		for (const index of child.guardedBy) {
			assertCaseResolves(collection, access.cases[index]!);
		}
	}

	return access.cases;
}

/**
 * The columns a node selects, in order: its children's fields and keys, the o2m foreign key and sort field, then the
 * primary key.
 */
export function resolveColumns(
	ctx: BuildContext,
	input: Pick<BuildNodeInput, 'collection' | 'query' | 'o2m'>,
	children: FieldTreeNode[],
): ResolvedColumn[] {
	const { collection, query } = input;
	const collectionOverview = ctx.schema.collections[collection]!;
	const columns = new Map<string, ResolvedColumn>();

	const inject = (field: string) => {
		if (columns.has(field)) return;

		columns.set(field, {
			fieldKey: field,
			outputPath: [field],
			field: collectionOverview.fields[field]!,
			fn: null,
			aliased: false,
			injected: true,
			guardedBy: [],
		});
	};

	for (const child of children) {
		if (child.type === 'field' || child.type === 'functionField') {
			// A requested field takes the place of a key an earlier child injected
			if (columns.has(child.fieldKey) && !columns.get(child.fieldKey)!.injected) continue;

			const isJson = child.type === 'functionField' && extractFunctionName(child.name) === 'json';
			const { fieldName, functionName } = parseFilterKey(child.name);
			const json = isJson ? parseJsonFunction(child.name) : null;
			const info = collectionOverview.fields[json ? json.field : fieldName];

			if (!info) continue;

			columns.set(child.fieldKey, {
				fieldKey: child.fieldKey,
				outputPath: [child.fieldKey],
				field: info,
				fn: resolveColumnFunction(ctx, collection, child, functionName, json),
				aliased: !!query.alias && child.fieldKey in query.alias,
				injected: false,
				guardedBy: child.guardedBy,
			});

			continue;
		}

		if (child.type === 'm2o') inject(child.relation.field);

		if (child.type === 'a2o') {
			inject(child.relation.field);
			inject(child.relation.meta!.one_collection_field!);
		}
	}

	if (input.o2m) {
		inject(input.o2m.field);
		if (input.o2m.meta?.sort_field) inject(input.o2m.meta.sort_field);
	}

	const isAggregate = !!(query.group || (query.aggregate && Object.keys(query.aggregate).length > 0));

	if (!isAggregate) inject(collectionOverview.primary);

	return [...columns.values()];
}

function resolveColumnFunction(
	ctx: BuildContext,
	collection: string,
	child: Extract<FieldTreeNode, { type: 'field' | 'functionField' }>,
	functionName: string | undefined,
	json: { path: string } | null,
): ResolvedFunction | null {
	if (json) return { kind: 'json', path: json.path };
	if (!functionName) return null;

	// A selected count(o2m) resolves its hop like a user path, so it reads under the counted collection's cases
	if (child.type === 'functionField') return resolvePath(ctx, collection, [child.name], 'user', '').fn;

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
	const { collection, query, backlink, parentRelation } = input;
	const fields = [...input.fields];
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

				if (backlink === false && relation === parentRelation) return false;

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

function outputOf(child: FieldTreeNode): ResolvedOutput {
	switch (child.type) {
		case 'field':
			return { kind: 'field', fieldKey: child.fieldKey, name: child.name, aliased: child.aliased === true };
		case 'functionField':
			return { kind: 'function', fieldKey: child.fieldKey, name: child.name, aliased: false };
		default:
			return { kind: child.type, fieldKey: child.fieldKey, name: child.fieldKey, aliased: false };
	}
}

/** Aggregate rows hold only the requested functions, so each is kept whole, even an empty one */
function aggregateOutput(query: Query): ResolvedOutput[] {
	return Object.keys(query.aggregate ?? {}).map((fn) => ({
		kind: 'aggregate',
		fieldKey: fn,
		name: fn,
		aliased: false,
	}));
}

/** Generated names of the selected json columns, so a sort can refer to them */
function jsonAliases(children: FieldTreeNode[]): Record<string, string> {
	const aliases: Record<string, string> = {};

	for (const child of children) {
		if (child.type === 'functionField' && extractFunctionName(child.name) === 'json') {
			aliases[applyFunctionToColumnName(child.fieldKey)] = child.name;
		}
	}

	return aliases;
}

function isO2MField(ctx: BuildContext, collection: string, field: string): boolean {
	const relation = findRelation(ctx.schema, collection, field);
	return !!relation && relation.related_collection === collection && relation.meta?.one_field === field;
}

/** Checks that a field exists, then that the read rules allow it */
function checkField(ctx: BuildContext, collection: string, field: string, at: string): void {
	if (!ctx.schema.collections[collection]!.fields[field]) {
		throw createFieldsForbiddenError(at, collection, [field]);
	}

	const allowed = getAllowedFields(ctx, collection);

	if (allowed && !allowed.has('*') && !allowed.has(field)) {
		throw createFieldsForbiddenError(at, collection, [field]);
	}
}

function checkFunction(info: FieldOverview, functionName: string): void {
	if (!(getFunctionsForType(info.type) as string[]).includes(functionName)) {
		throw new InvalidQueryError({ reason: `Invalid function specified "${functionName}"` });
	}
}

function joinPath(at: string, field: string): string {
	return at ? `${at}.${field}` : field;
}

/** The field a field node reads, without its alias or function */
function getUnaliasedFieldKey(fieldNode: FieldTreeNode): string {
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
