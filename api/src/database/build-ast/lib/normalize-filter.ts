import type { Filter } from '@directus/types';
import {
	expandImplicitOperators,
	getRelation,
	getRelationInfo,
	isImplicitRelation,
	isObject,
	shiftLogicalOperatorsUp,
} from '@directus/utils';
import hash from 'object-hash';
import type { BuildContext } from '../build-ast.js';
import type { PathMode } from './resolve-path.js';

type Node = Record<string, unknown>;

const LOGICAL = ['_and', '_or'];
const RELATIONAL = ['_some', '_none'];

/**
 * Brings a filter into the canonical form the README describes:
 *
 * 0. Implicit Eq and Implicit And (`expandImplicitOperators`), so every object has one key
 * 1. Implicit Some: every Many Relation is followed by `_some` or `_none`
 * 2. Logical operator movement: `_and`/`_or` above the fields they were nested in, but never out of `_some`/`_none`
 * 3. Simplifications: nested `_and`/`_or` of the same kind flattened, duplicate branches removed, single branches
 *    unwrapped
 * 4. Relational merging: `_some` on the same path in an `_or`, and `_none` on the same path in an `_and`, merged
 * 5. For a `system` filter (a permission rule), parts that hold no condition removed; a user filter can't hold them, as
 *    `validateFilter` refuses them
 *
 * A filter without any condition becomes `{}`.
 */
export function normalizeFilter(ctx: BuildContext, collection: string, filter: Filter, mode: PathMode): Filter {
	const withSome = applyImplicitSome(ctx, collection, expandImplicitOperators(filter));
	const shifted = shiftLogicalOperatorsUp(withSome as Filter);

	return simplify(shifted, mode) as Filter;
}

/** Wraps what follows a Many Relation in `_some`, unless it already is a `_some` or `_none` */
function applyImplicitSome(ctx: BuildContext, collection: string, node: unknown): unknown {
	if (!isObject(node)) return node;

	const result: Node = {};

	for (const [key, value] of Object.entries(node)) {
		if (LOGICAL.includes(key) && Array.isArray(value)) {
			result[key] = value.map((branch) => applyImplicitSome(ctx, collection, branch));
		} else if (key.startsWith('_')) {
			result[key] = value;
		} else {
			result[key] = applyImplicitSomeToField(ctx, collection, key, value);
		}
	}

	return result;
}

function applyImplicitSomeToField(ctx: BuildContext, collection: string, key: string, value: unknown): unknown {
	const relation = followKey(ctx, collection, key);

	// A plain field, a function, or a key that doesn't resolve, which `resolveFilter` reports
	if (!relation) return value;

	// Only `null` is left unexpanded, from a permission rule like `{ comments: null }`
	if (!isObject(value)) return relation.many ? mapManyOperator(primaryOf(ctx, relation.to), '_eq', value) : value;

	if (!relation.many) return applyImplicitSome(ctx, relation.to, value);

	const keys = Object.keys(value);

	if (keys.length === 1 && RELATIONAL.includes(keys[0]!)) {
		const [operator, subFilter] = Object.entries(value)[0]!;
		return { [operator]: applyImplicitSome(ctx, relation.to, subFilter) };
	}

	if (keys.length === 1 && keys[0]!.startsWith('_') && !LOGICAL.includes(keys[0]!)) {
		return mapManyOperator(primaryOf(ctx, relation.to), keys[0]!, value[keys[0]!]);
	}

	return { _some: applyImplicitSome(ctx, relation.to, value) };
}

/**
 * An operator on a Many Relation field itself: whether it has related items for `_null`/`_empty` (and `_eq: null`),
 * otherwise the related primary key compared inside `_some`, as Implicit Eq does
 */
function mapManyOperator(primary: string, operator: string, operand: unknown): Node {
	const isNull = operator === '_null' || operator === '_empty';
	const isNotNull = operator === '_nnull' || operator === '_nempty';
	const nullValue = operand === null;

	if ((isNull && operand !== false) || (isNotNull && operand === false)) return { _none: {} };
	if (isNull || isNotNull) return { _some: {} };
	if (nullValue && (operator === '_eq' || operator === '_ieq')) return { _none: {} };
	if (nullValue && (operator === '_neq' || operator === '_nieq')) return { _some: {} };

	return { _some: { [primary]: { [operator]: operand } } };
}

function primaryOf(ctx: BuildContext, collection: string): string {
	return ctx.schema.collections[collection]!.primary;
}

/** The collection a key leads to, and whether it's a Many Relation; `null` for a field that isn't relational */
function followKey(ctx: BuildContext, collection: string, key: string): { to: string; many: boolean } | null {
	if (!ctx.schema.collections[collection]) return null;

	if (isImplicitRelation(key)) {
		const { relation } = getRelationInfo(ctx.schema.relations, collection, key);
		if (!relation || !ctx.schema.collections[relation.collection]) return null;

		return { to: relation.collection, many: true };
	}

	const [field, scope] = key.split(':') as [string, string | undefined];
	const relation = getRelation(ctx.schema.relations, collection, field);
	if (!relation) return null;

	const { relationType } = getRelationInfo([relation], collection, field);

	let target: { to: string | null; many: boolean } | null = null;

	if (relationType === 'm2o') target = { to: relation.related_collection, many: false };
	if (relationType === 'o2m') target = { to: relation.collection, many: true };
	if (relationType === 'a2o') target = { to: scope ?? null, many: false };

	if (!target?.to || !ctx.schema.collections[target.to]) return null;

	return { to: target.to, many: target.many };
}

/** Simplifies bottom-up; see `normalizeFilter` for the rules */
function simplify(node: unknown, mode: PathMode): unknown {
	if (!isObject(node)) return node;

	const entries = Object.entries(node);

	if (entries.length === 0) return {};

	const [key, value] = entries[0]!;

	if (LOGICAL.includes(key) && Array.isArray(value)) {
		return simplifyLogical(key as '_and' | '_or', value, mode);
	}

	// An empty sub-filter still asks whether there are related items
	if (RELATIONAL.includes(key)) return { [key]: simplify(value, mode) };

	if (key.startsWith('_')) return node;

	const child = simplify(value, mode);

	if (mode === 'system' && isEmpty(child)) return {};

	return { [key]: child };
}

function simplifyLogical(operator: '_and' | '_or', rawBranches: unknown[], mode: PathMode): unknown {
	let branches = rawBranches.map((branch) => simplify(branch, mode));

	if (mode === 'system') {
		// `{}` matches every row: it decides an `_or`, and adds nothing to an `_and`
		if (operator === '_or' && branches.some(isEmpty)) return {};
		branches = branches.filter((branch) => !isEmpty(branch));
	}

	branches = branches.flatMap((branch) => {
		if (isObject(branch) && Object.keys(branch).length === 1 && Array.isArray(branch[operator])) {
			return branch[operator] as unknown[];
		}

		return [branch];
	});

	branches = mergeRelational(operator, branches, mode);
	branches = uniqueBy(branches, (branch) => hash(branch as object));

	if (branches.length === 0) return {};
	if (branches.length === 1) return branches[0];

	return { [operator]: branches };
}

/**
 * Merges the `_some` on the same path in an `_or`, or the `_none` on the same path in an `_and`, into one holding an
 * `_or`. Each `_some`/`_none` becomes its own subquery, so merging reads the related rows once.
 */
function mergeRelational(operator: '_and' | '_or', branches: unknown[], mode: PathMode): unknown[] {
	const relational = operator === '_or' ? '_some' : '_none';
	const groups = new Map<string, { index: number; path: string[]; subFilters: unknown[] }>();
	const result: unknown[] = [];

	for (const branch of branches) {
		const chain = getRelationalChain(branch);

		if (!chain || chain.operator !== relational) {
			result.push(branch);
			continue;
		}

		const pathKey = JSON.stringify(chain.path);
		const group = groups.get(pathKey);

		if (group) {
			group.subFilters.push(chain.subFilter);
			continue;
		}

		groups.set(pathKey, { index: result.length, path: chain.path, subFilters: [chain.subFilter] });
		result.push(branch);
	}

	for (const { index, path, subFilters } of groups.values()) {
		if (subFilters.length === 1) continue;

		const merged = simplify({ _or: subFilters }, mode);

		result[index] = path.reduceRight<unknown>((inner, key) => ({ [key]: inner }), { [relational]: merged });
	}

	return result;
}

/** The fields leading to a `_some`/`_none`, e.g. `{ author: { articles: { _some: x } } }` */
function getRelationalChain(node: unknown): { path: string[]; operator: string; subFilter: unknown } | null {
	const path: string[] = [];
	let current = node;

	while (isObject(current) && Object.keys(current).length === 1) {
		const [key, value] = Object.entries(current)[0]!;

		if (RELATIONAL.includes(key)) return path.length > 0 ? { path, operator: key, subFilter: value } : null;
		if (key.startsWith('_')) return null;

		path.push(key);
		current = value;
	}

	return null;
}

function isEmpty(value: unknown): boolean {
	return isObject(value) && Object.keys(value).length === 0;
}

function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
	const seen = new Set<string>();

	return items.filter((item) => {
		const itemKey = key(item);
		if (seen.has(itemKey)) return false;
		seen.add(itemKey);
		return true;
	});
}
