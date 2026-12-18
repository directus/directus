import { type DirectusError, ForbiddenError, isDirectusError } from '@directus/errors';
import type { Filter, Permission } from '@directus/types';
import hash from 'object-hash';
import { useLogger } from '../../../logger/index.js';
import { createFieldsForbiddenError } from '../../../permissions/utils/create-error.js';
import type { BuildContext } from '../build-ast.js';
import { normalizeFilter } from './normalize-filter.js';
import { type ResolvedFilter, resolveFilter } from './resolve-filter.js';
import { getPathFields, type ResolvedPath } from './resolve-path.js';

export type ResolvedCase =
	| { rule: Filter; filter: ResolvedFilter }
	| {
			rule: Filter;
			/** What resolving the rule threw */
			error: DirectusError<unknown>;
			/** The rule's first permission row, named in the log */
			permission: Permission;
	  };

export interface Access {
	cases: ResolvedCase[];
	/** Indexes into `cases` by field, `*` included */
	caseMap: Record<string, number[]>;
	/** Fields a permission row without an item rule allows; `null` when one allows `*` */
	unconditionalFields: ReadonlySet<string> | null;
}

interface DedupedRule {
	rule: Filter;
	fields: Set<string>;
	permission: Permission;
}

const NO_FIELDS: ReadonlySet<string> = new Set();

/** Per build: each collection's deduplicated rules and how each one resolved */
const cache = new WeakMap<
	BuildContext,
	{ collections: Map<string, DedupedRule[]>; cases: Map<Filter, ResolvedCase> }
>();

/**
 * The cases of a collection for the requested fields, one per distinct rule, each resolved as a system filter. A case
 * that doesn't resolve keeps its error, so the caller can fail or keep it.
 */
export function resolveCases(ctx: BuildContext, collection: string, requestedKeys: string[]): Access {
	const collectionRules = ctx.rules?.read.get(collection);
	// Without permission rows, no field is unconditional
	const unconditionalFields = collectionRules ? collectionRules.unconditionalFields : NO_FIELDS;
	const cases: ResolvedCase[] = [];
	const caseMap: Record<string, number[]> = {};

	for (const { rule, fields, permission } of getDedupedRules(ctx, collection)) {
		// A rule that allows none of the requested fields can't change the result
		if (requestedKeys.length > 0 && !fields.has('*') && !requestedKeys.some((key) => fields.has(key))) continue;

		for (const field of fields) {
			(caseMap[field] ??= []).push(cases.length);
		}

		cases.push(resolveCase(ctx, collection, rule, permission));
	}

	return { cases, caseMap, unconditionalFields };
}

/**
 * Indexes of the cases that grant the field, any one being enough, or `[]` when every readable row may read it, so the
 * query needs no CASE WHEN.
 */
export function getGuardedBy(access: Access, collection: string, field: string): number[] {
	const { caseMap, unconditionalFields } = access;

	// The field checks only let through fields that some rule allows
	if (!caseMap['*'] && !caseMap[field]) {
		throw new Error(`Cannot extract access permissions for field "${field}" in collection "${collection}"`);
	}

	if (!unconditionalFields || unconditionalFields.has(field)) return [];

	return [...(caseMap['*'] ?? []), ...(caseMap[field] ?? [])];
}

/**
 * Indexes of the cases that grant every one of the fields, `[]` when every readable row may read them all, or `null`
 * when no case grants them all.
 */
export function getGuardedByAll({ caseMap, unconditionalFields }: Access, fields: string[]): number[] | null {
	// `null` while every row may read the fields so far
	let granting: number[] | null = null;

	for (const field of fields) {
		if (!unconditionalFields || unconditionalFields.has(field)) continue;

		const guardedBy = [...(caseMap['*'] ?? []), ...(caseMap[field] ?? [])];

		granting = granting ? granting.filter((index) => guardedBy.includes(index)) : guardedBy;

		if (granting.length === 0) return null;
	}

	return granting ?? [];
}

/**
 * When every case's rule ends up in the SQL, each must resolve. Next to a `{}` case none ends up in the WHERE, so none
 * has to.
 */
export function assertCasesResolve(collection: string, cases: ResolvedCase[]): void {
	if (cases.some(({ rule }) => Object.keys(rule).length === 0)) return;

	for (const resolvedCase of cases) {
		assertCaseResolves(collection, resolvedCase);
	}
}

/**
 * Throws for a rule that doesn't resolve, and names the rule in the log.
 */
export function assertCaseResolves(collection: string, resolvedCase: ResolvedCase): void {
	if ('filter' in resolvedCase) return;

	const { error, permission } = resolvedCase;

	useLogger().error(
		{ collection, action: 'read', policy: permission.policy, permission: permission.id },
		`Permission rule doesn't resolve: ${error.message}`,
	);

	throw new ForbiddenError();
}

/**
 * Whether every item the read rules let through can read the field: a rule without a filter grants it, or every rule
 * that grants a field does. `true` under full access.
 */
export function isAllowedOnAllItems(ctx: BuildContext, collection: string, field: string): boolean {
	if (!ctx.rules) return true;

	const collectionRules = ctx.rules.read.get(collection);

	if (!collectionRules) return false;

	const { unconditionalFields } = collectionRules;

	if (!unconditionalFields || unconditionalFields.has(field)) return true;

	const granting = getDedupedRules(ctx, collection).filter(({ fields }) => fields.size > 0);

	return granting.length > 0 && granting.every(({ fields }) => fields.has('*') || fields.has(field));
}

/**
 * Checks that every field on the path is allowed on all items.
 */
export function assertAllowedOnAllItems(
	ctx: BuildContext,
	collection: string,
	path: ResolvedPath,
	nodePath: string,
): void {
	for (const { collection: holder, field, table } of getPathFields(collection, path)) {
		if (!isAllowedOnAllItems(ctx, holder, field)) {
			const at = [nodePath, ...path.parts.slice(0, table)].filter(Boolean).join('.');
			throw createFieldsForbiddenError(at, holder, [field]);
		}
	}
}

/** A collection's permission rows, one per distinct item rule, each with the fields of every row that has it */
function getDedupedRules(ctx: BuildContext, collection: string): DedupedRule[] {
	let state = cache.get(ctx);

	if (!state) {
		state = { collections: new Map(), cases: new Map() };
		cache.set(ctx, state);
	}

	const cached = state.collections.get(collection);
	if (cached) return cached;

	const rows = ctx.rules?.read.get(collection)?.permissions ?? [];
	const byHash = new Map<string, DedupedRule>();

	for (const permission of rows) {
		const rule = permission.permissions ?? {};

		// Arrays are sorted, so rules that differ only in array order become one case
		const ruleHash = hash(rule, { algorithm: 'passthrough', unorderedArrays: true });

		let deduped = byHash.get(ruleHash);

		if (!deduped) {
			deduped = { rule, fields: new Set(), permission };
			byHash.set(ruleHash, deduped);
		}

		for (const field of permission.fields ?? []) {
			deduped.fields.add(field);
		}
	}

	const dedupedRules = [...byHash.values()];
	state.collections.set(collection, dedupedRules);

	return dedupedRules;
}

function resolveCase(ctx: BuildContext, collection: string, rule: Filter, permission: Permission): ResolvedCase {
	const resolved = cache.get(ctx)!.cases;
	const cached = resolved.get(rule);
	if (cached) return cached;

	let resolvedCase: ResolvedCase;

	try {
		// The normalized rule, so a rule like `{ _or: [{}, …] }` is seen as the `{}` that grants every item
		const normalized = normalizeFilter(ctx, collection, rule, 'system');
		resolvedCase = { rule: normalized, filter: resolveFilter(ctx, collection, normalized, 'system', '') };
	} catch (error) {
		if (!isDirectusError(error)) throw error;

		resolvedCase = { rule, error, permission };
	}

	resolved.set(rule, resolvedCase);

	return resolvedCase;
}
