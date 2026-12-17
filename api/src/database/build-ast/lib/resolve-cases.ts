import { type DirectusError, ForbiddenError, isDirectusError } from '@directus/errors';
import type { Filter, Permission } from '@directus/types';
import { isObject } from '@directus/utils';
import hash from 'object-hash';
import { useLogger } from '../../../logger/index.js';
import { hasItemPermissions } from '../../../permissions/utils/has-item-permissions.js';
import type { BuildContext } from '../build-ast.js';
import { getFilterPath } from '../utils/get-filter-path.js';
import { isRelationalFilter } from '../utils/is-relational-filter.js';
import { type ResolvedFilter, resolveFilter } from './resolve-filter.js';
import { type ResolvedPath, resolveJoinHops } from './resolve-path.js';

export type ResolvedCase =
	| { rule: Filter; filter: ResolvedFilter }
	| {
			rule: Filter;
			/** What resolving the rule threw */
			error: DirectusError<unknown>;
			/** The rule's first permission row, named in the log */
			permission: Permission;
			joins: Pick<ResolvedPath, 'parts' | 'hops'>[];
	  };

export interface Access {
	cases: ResolvedCase[];
	/** Indexes into `cases` by field, `*` included */
	caseMap: Record<string, number[]>;
	/** Fields from permission rows that allow every item */
	unconditional: ReadonlySet<string>;
}

interface DedupedRule {
	rule: Filter;
	fields: Set<string>;
	permission: Permission;
}

interface CollectionRules {
	deduped: DedupedRule[];
	unconditional: ReadonlySet<string>;
}

/** Per build: each collection's deduplicated rules and how each one resolved */
const cache = new WeakMap<
	BuildContext,
	{ collections: Map<string, CollectionRules>; cases: Map<Filter, ResolvedCase> }
>();

/**
 * The cases of a collection for the requested fields, one per distinct rule, each resolved as a system filter. A case
 * that doesn't resolve keeps its error and the joins it still makes, so the caller can fail or keep it.
 */
export function resolveCases(ctx: BuildContext, collection: string, requestedKeys: string[]): Access {
	const { deduped, unconditional } = getCollectionRules(ctx, collection);
	const cases: ResolvedCase[] = [];
	const caseMap: Record<string, number[]> = {};

	for (const { rule, fields, permission } of deduped) {
		// A rule that allows none of the requested fields can't change the result
		if (requestedKeys.length > 0 && !fields.has('*') && !requestedKeys.some((key) => fields.has(key))) continue;

		for (const field of fields) {
			(caseMap[field] ??= []).push(cases.length);
		}

		cases.push(resolveCase(ctx, collection, rule, permission));
	}

	return { cases, caseMap, unconditional };
}

/**
 * Indexes of the cases that grant the field, any one being enough, or `[]` when every readable row may read it, so the
 * query needs no CASE WHEN.
 */
export function getGuardedBy(access: Access, collection: string, field: string): number[] {
	const { caseMap, unconditional } = access;

	// The field checks only let through fields that some rule allows
	if (!caseMap['*'] && !caseMap[field]) {
		throw new Error(`Cannot extract access permissions for field "${field}" in collection "${collection}"`);
	}

	if (unconditional.has('*') || unconditional.has(field)) return [];

	return [...(caseMap['*'] ?? []), ...(caseMap[field] ?? [])];
}

/**
 * When every case's rule ends up in the SQL, each must resolve. Next to a `{}` case the others only add joins, so none
 * has to.
 */
export function assertCasesResolve(collection: string, cases: ResolvedCase[]): void {
	if (cases.some(({ rule }) => Object.keys(rule).length === 0)) return;

	for (const resolvedCase of cases) {
		assertCaseResolves(collection, resolvedCase);
	}
}

/**
 * Throws a plain 403 for a rule that doesn't resolve, and names the rule in the log.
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

function getCollectionRules(ctx: BuildContext, collection: string): CollectionRules {
	let state = cache.get(ctx);

	if (!state) {
		state = { collections: new Map(), cases: new Map() };
		cache.set(ctx, state);
	}

	let collectionRules = state.collections.get(collection);
	if (collectionRules) return collectionRules;

	const rows = ctx.rules?.read.get(collection) ?? [];
	const byHash = new Map<string, DedupedRule>();
	const unconditional = new Set<string>();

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
			if (!hasItemPermissions(permission)) unconditional.add(field);
		}
	}

	collectionRules = { deduped: [...byHash.values()], unconditional };
	state.collections.set(collection, collectionRules);

	return collectionRules;
}

function resolveCase(ctx: BuildContext, collection: string, rule: Filter, permission: Permission): ResolvedCase {
	const resolved = cache.get(ctx)!.cases;
	const cached = resolved.get(rule);
	if (cached) return cached;

	let resolvedCase: ResolvedCase;

	try {
		resolvedCase = { rule, filter: resolveFilter(ctx, collection, rule, 'system', '') };
	} catch (error) {
		if (!isDirectusError(error)) throw error;

		resolvedCase = { rule, error, permission, joins: collectJoins(ctx, collection, rule) };
	}

	resolved.set(rule, resolvedCase);

	return resolvedCase;
}

/**
 * The joins a rule still makes next to a `{}` case: each relational path, in walk order, with the hops that resolve
 * from its start. `_some`/`_none` add none, and neither does a nested `_or` holding `{}`.
 */
function collectJoins(ctx: BuildContext, collection: string, filter: Filter): Pick<ResolvedPath, 'parts' | 'hops'>[] {
	const joins: Pick<ResolvedPath, 'parts' | 'hops'>[] = [];

	for (const [key, value] of Object.entries(filter)) {
		if (key === '_and' || key === '_or') {
			if (!Array.isArray(value)) continue;

			const subFilters = value as Filter[];

			if (key === '_or' && subFilters.some((subFilter) => Object.keys(subFilter).length === 0)) continue;

			for (const subFilter of subFilters) {
				joins.push(...collectJoins(ctx, collection, subFilter));
			}

			continue;
		}

		const path = isObject(value) ? getFilterPath(key, value) : [key];

		if (path.includes('_some') || path.includes('_none')) continue;
		if (!isRelationalFilter(ctx.schema, collection, path)) continue;

		const hops = resolveJoinHops(ctx, collection, path);
		const leaf = hops.length === path.length ? hops.at(-1) : undefined;

		// The leaf is read from the table before it, so an m2o or a2o leaf needs no join
		if (leaf?.type === 'm2o' || leaf?.type === 'a2o') hops.pop();

		if (hops.length > 0) joins.push({ parts: path, hops });
	}

	return joins;
}
