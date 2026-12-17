import { InvalidQueryError } from '@directus/errors';
import type { FieldOverview, Relation } from '@directus/types';
import { getFunctionsForType, getRelationInfo, isImplicitRelation } from '@directus/utils';
import { assertCollectionActiveWithRules } from '../../../permissions/modules/assert-collection-active/assert-collection-active.js';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../../permissions/utils/create-error.js';
import { extractFunctionName } from '../../../utils/extract-function-name.js';
import { parseFilterKey } from '../../../utils/parse-filter-key.js';
import { parseJsonFunction } from '../../helpers/fn/json/parse-function.js';
import type { BuildContext } from '../build-ast.js';
import { findRelation } from './find-relation.js';
import { getAllowedFields } from './get-allowed-fields.js';
import { assertCasesResolve, resolveCases, type ResolvedCase } from './resolve-cases.js';

/**
 * Who wrote a path. A `user` path comes from the request and is checked part by part. A `system` path comes from server
 * code or a permission rule and skips the checks, and a count in it reads every row.
 */
export type PathMode = 'user' | 'system';

/** A relation a path crosses, with the keys that join it */
export type ResolvedHop = {
	/** The collection the hop leaves */
	from: string;
	/** The collection the hop reaches; for a2o, the `:scope` collection */
	to: string;
	/** The column on `from` the join matches */
	fromKey: string;
	/** The column on `to` it matches */
	toKey: string;
} & (
	| { type: 'm2o' | 'o2m'; collectionField: null }
	| {
			type: 'a2o' | 'o2a';
			/** The a2o side's column holding each item's related collection */
			collectionField: string;
	  }
);

/** A field path resolved hop by hop from its collection (e.g. `title`, `author.name`, `year(date)`) */
export interface ResolvedPath {
	/** The parts as written, aliases applied and `:scope` included (e.g. `['item:pages', 'title']`) */
	parts: string[];
	/** The joins that lead to the table holding `field`, in order */
	hops: ResolvedHop[];
	/** The field read, or the related primary key when the path ends on an alias field or `$FOLLOW` */
	field: FieldOverview;
	/** The function (e.g. `year`, a json path, `count(o2m)`) to apply to the field, if any */
	fn: ResolvedFunction | null;
	/** The join the SQL adds for an m2o or scoped a2o leaf on a multi-part path; nothing reads it */
	leafJoin: ResolvedHop | null;
}

export type ResolvedFunction =
	/** A column function (e.g. `year`, `month`, `count` on a json array) */
	| { kind: 'column'; name: string }
	/** A value inside a json field (e.g. `.a` for `json(data, a)`) */
	| { kind: 'json'; path: string }
	/** A count of related rows (e.g. `count(comments)`), under the counted collection's cases; `[]` for full access */
	| { kind: 'relationalCount'; hop: ResolvedHop; cases: ResolvedCase[] };

/**
 * Resolves a field path hop by hop, checking every part. `nodePath` is the full path of the node it starts from. In
 * `user` mode, a missing part and an unreadable one throw the same Forbidden error, before any other check. `usage`
 * picks the error for a function that doesn't fit its field: an invalid filter key for filters, an invalid function
 * otherwise.
 */
export function resolvePath(
	ctx: BuildContext,
	collection: string,
	path: string[],
	mode: PathMode,
	nodePath: string,
	usage: 'filter' | 'column' = 'filter',
): ResolvedPath {
	const hops: ResolvedHop[] = [];
	let current = collection;

	const pathAt = (length: number) => [nodePath, ...path.slice(0, length)].filter(Boolean).join('.');

	for (let index = 0; index < path.length; index++) {
		const part = path[index]!;
		const isLast = index === path.length - 1;

		if (isImplicitRelation(part)) {
			const hop = followImplicitRelation(ctx, current, part, mode, pathAt(index + 1));
			hops.push(hop);
			current = hop.to;

			if (isLast) return { parts: [...path], hops, field: primaryKeyInfo(ctx, current), fn: null, leafJoin: null };

			continue;
		}

		const [fieldPart, scope] = part.split(':') as [string, string | undefined];
		const json = extractFunctionName(fieldPart) === 'json' ? parseJsonFunction(fieldPart) : null;

		const { fieldName, functionName } = json
			? { fieldName: json.field, functionName: 'json' }
			: parseFilterKey(fieldPart);

		const info = ctx.schema.collections[current]!.fields[fieldName];

		if (!isLast) {
			if (mode === 'user') checkField(ctx, current, fieldName, info, pathAt(index));

			const hop = followRelation(ctx, current, fieldName, scope);

			if (!hop) {
				throw new InvalidQueryError({ reason: `"${current}.${fieldPart}" is not a relational field` });
			}

			checkHopTarget(ctx, hop.to, mode, pathAt(index + 1));
			hops.push(withKeys(ctx, hop));
			current = hop.to;
			continue;
		}

		if (!info) {
			if (mode === 'user') throw createFieldsForbiddenError(pathAt(index), current, [fieldName]);
			throw new InvalidQueryError({ reason: `Invalid filter key "${fieldPart}" on "${current}"` });
		}

		if (mode === 'user') checkField(ctx, current, fieldName, info, pathAt(index));

		if (functionName) {
			if (!(getFunctionsForType(info.type) as string[]).includes(functionName)) {
				if (usage === 'column') throw new InvalidQueryError({ reason: `Invalid function specified "${functionName}"` });
				throw new InvalidQueryError({ reason: `Invalid filter key "${fieldPart}" on "${current}"` });
			}

			if (json) {
				// Filters don't support json()
				if (usage === 'filter') {
					throw new InvalidQueryError({ reason: `Invalid filter key "${fieldPart}" on "${current}"` });
				}

				return { parts: [...path], hops, field: info, fn: { kind: 'json', path: json.path }, leafJoin: null };
			}

			const countHop =
				functionName === 'count' && info.type === 'alias' ? followRelation(ctx, current, fieldName) : null;

			if (countHop) {
				let cases: ResolvedCase[] = [];

				if (mode === 'user' && ctx.rules) {
					checkHopTarget(ctx, countHop.to, 'user', [pathAt(index), fieldName].filter(Boolean).join('.'));
					cases = resolveCases(ctx, countHop.to, []).cases;
					assertCasesResolve(countHop.to, cases);
				}

				return {
					parts: [...path],
					hops,
					field: info,
					fn: { kind: 'relationalCount', hop: withKeys(ctx, countHop), cases },
					leafJoin: null,
				};
			}

			return { parts: [...path], hops, field: info, fn: { kind: 'column', name: functionName }, leafJoin: null };
		}

		if (info.type === 'alias') {
			const hop = followRelation(ctx, current, fieldName);

			if (hop) {
				// Only the primary key is appended, so its collection skips the active and rules checks
				checkHopTarget(ctx, hop.to, 'system', pathAt(index + 1));
				hops.push(withKeys(ctx, hop));

				return { parts: [...path], hops, field: primaryKeyInfo(ctx, hop.to), fn: null, leafJoin: null };
			}
		}

		// A relational leaf still gets joined, though nothing reads it
		const leafHop = path.length > 1 ? followRelation(ctx, current, fieldName, scope, true) : null;
		const leafJoin = leafHop && ctx.schema.collections[leafHop.to] ? withKeys(ctx, leafHop) : null;

		return { parts: [...path], hops, field: info, fn: null, leafJoin };
	}

	throw new InvalidQueryError({ reason: 'Empty field path' });
}

/** A hop before its keys are read, one variant per relation type */
type UnkeyedHop = ResolvedHop extends infer Hop
	? Hop extends unknown
		? Omit<Hop, 'fromKey' | 'toKey'> & { relation: Relation }
		: never
	: never;

/**
 * The hops a path joins from its start, unchecked. They stop at the first part that isn't a relation or leads to an
 * unknown collection.
 */
export function resolveJoinHops(ctx: BuildContext, collection: string, path: string[]): ResolvedHop[] {
	const hops: ResolvedHop[] = [];
	let current = collection;

	for (const part of path) {
		let hop: ResolvedHop | null = null;

		if (isImplicitRelation(part)) {
			const { relation, relationType } = getRelationInfo(ctx.schema.relations, current, part);
			const target = relation && ctx.schema.collections[relation.collection];
			const collectionField = relationType === 'o2a' ? relation!.meta!.one_collection_field! : null;

			if (target && target.fields[relation.field] && (!collectionField || target.fields[collectionField])) {
				const keys = {
					from: current,
					to: relation.collection,
					fromKey: ctx.schema.collections[current]!.primary,
					toKey: relation.field,
				};

				hop = collectionField
					? { type: 'o2a', ...keys, collectionField }
					: { type: 'o2m', ...keys, collectionField: null };
			}
		} else {
			const [fieldPart, scope] = part.split(':') as [string, string | undefined];
			const unkeyed = followRelation(ctx, current, fieldPart, scope, true);
			if (unkeyed && ctx.schema.collections[unkeyed.to]) hop = withKeys(ctx, unkeyed);
		}

		if (!hop) break;

		hops.push(hop);
		current = hop.to;
	}

	return hops;
}

/**
 * The hop through a relational field, without its keys, or null if the field isn't relational. An unscoped a2o field
 * throws, or returns null when `lenient`.
 */
function followRelation(
	ctx: BuildContext,
	collection: string,
	field: string,
	scope?: string,
	lenient = false,
): UnkeyedHop | null {
	const knownRelation = findRelation(ctx.schema, collection, field);
	if (!knownRelation) return null;

	const { relation, relationType } = getRelationInfo([knownRelation], collection, field);
	if (!relation || !relationType) return null;

	switch (relationType) {
		case 'm2o':
			return { type: 'm2o', from: collection, to: relation.related_collection!, collectionField: null, relation };
		case 'o2m':
			return { type: 'o2m', from: collection, to: relation.collection, collectionField: null, relation };
		case 'a2o':
			if (!scope) {
				if (lenient) return null;

				throw new InvalidQueryError({
					reason: 'You have to provide a collection scope when sorting or filtering on a many-to-any item',
				});
			}

			return {
				type: 'a2o',
				from: collection,
				to: scope,
				collectionField: relation.meta!.one_collection_field!,
				relation,
			};
		default:
			return null;
	}
}

function withKeys(ctx: BuildContext, { relation, ...hop }: UnkeyedHop): ResolvedHop {
	const primary = (collection: string) => ctx.schema.collections[collection]!.primary;

	if (hop.type === 'm2o' || hop.type === 'a2o') {
		return { ...hop, fromKey: relation.field, toKey: primary(hop.to) };
	}

	return { ...hop, fromKey: primary(hop.from), toKey: relation.field };
}

/**
 * Follows `$FOLLOW(collection, field)` and `$FOLLOW(collection, field, collectionField)`. The target is checked like
 * any hop and its keys must exist, but reading them needs no permission.
 */
function followImplicitRelation(
	ctx: BuildContext,
	collection: string,
	part: string,
	mode: PathMode,
	targetAt: string,
): ResolvedHop {
	const { relation, relationType } = getRelationInfo(ctx.schema.relations, collection, part);
	const target = relation!.collection;

	if (!ctx.schema.collections[target]) throw createCollectionForbiddenError(targetAt, target);

	checkHopTarget(ctx, target, mode, targetAt);

	const collectionField = relationType === 'o2a' ? relation!.meta!.one_collection_field! : null;

	for (const key of [relation!.field, ...(collectionField ? [collectionField] : [])]) {
		if (ctx.schema.collections[target]!.fields[key]) continue;
		if (mode === 'user') throw createFieldsForbiddenError(targetAt, target, [key]);
		throw new InvalidQueryError({ reason: `Invalid filter key "${key}" on "${target}"` });
	}

	const keys = {
		from: collection,
		to: target,
		fromKey: ctx.schema.collections[collection]!.primary,
		toKey: relation!.field,
	};

	return collectionField ? { type: 'o2a', ...keys, collectionField } : { type: 'o2m', ...keys, collectionField: null };
}

/**
 * In `user` mode a hop's target must be active and have read rules. In `system` mode it only has to exist, since rules
 * and system filters can join inactive collections.
 */
export function checkHopTarget(ctx: BuildContext, collection: string, mode: PathMode, targetAt: string): void {
	if (mode !== 'user') {
		if (!ctx.schema.collections[collection]) throw createCollectionForbiddenError(targetAt, collection);
		return;
	}

	assertCollectionActiveWithRules({ collection, rules: ctx.rules }, ctx);

	if (ctx.rules && !ctx.rules.read.has(collection)) {
		throw createCollectionForbiddenError(targetAt, collection);
	}
}

/** Checks that a field exists, then that the read rules allow it */
function checkField(
	ctx: BuildContext,
	collection: string,
	field: string,
	info: FieldOverview | undefined,
	fieldAt: string,
): void {
	const allowed = getAllowedFields(ctx, collection);

	if (!info || (allowed && !allowed.has('*') && !allowed.has(field))) {
		throw createFieldsForbiddenError(fieldAt, collection, [field]);
	}
}

function primaryKeyInfo(ctx: BuildContext, collection: string): FieldOverview {
	const collectionOverview = ctx.schema.collections[collection]!;
	return collectionOverview.fields[collectionOverview.primary]!;
}
