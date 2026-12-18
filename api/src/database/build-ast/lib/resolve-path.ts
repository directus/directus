import { InvalidQueryError } from '@directus/errors';
import type { FieldOverview, Relation } from '@directus/types';
import { getFunctionsForType, getRelation, getRelationInfo, isImplicitRelation } from '@directus/utils';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../../permissions/utils/create-error.js';
import { extractFunctionName } from '../../../utils/extract-function-name.js';
import { parseFilterKey } from '../../../utils/parse-filter-key.js';
import { parseJsonFunction } from '../../helpers/fn/json/parse-function.js';
import type { BuildContext } from '../build-ast.js';
import { assertQueryable } from '../utils/assert-queryable.js';
import { assertScopeAllowed } from '../utils/assert-scope-allowed.js';
import { assertCasesResolve, getGuardedByAll, resolveCases, type ResolvedCase } from './resolve-cases.js';

/**
 * Who wrote a path. A `user` path comes from the request and is checked part by part. A `system` path comes from server
 * code or a permission rule and skips the checks.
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
	/** The columns that identify a row of `to` (e.g. primary key) */
	keyColumns: string[];
	/**
	 * The read rules of `to`; `[]` for full access, a `system` path, or a `_some`/`_none`
	 */
	cases: ResolvedCase[];
} & (
	| { type: 'm2o' | 'o2m'; collectionField: null }
	| {
			type: 'a2o' | 'o2a';
			/** The a2o side's column holding each item's related collection */
			collectionField: string;
			/**
			 * Whether the a2o side's key column has a text type. The primary key it matches is cast to text, so a key column
			 * of another type (e.g. uuid) has to be cast too
			 */
			textKey: boolean;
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
}

export type ResolvedFunction =
	/** A column function (e.g. `year`, `month`, `count` on a json array) */
	| { kind: 'column'; name: string }
	/**
	 * A value inside a json field (e.g. `.a` for `json(data, a)`). A `_json` filter sets the type it's compared as,
	 * numeric for a number or a list of numbers.
	 */
	| { kind: 'json'; path: string; returnType?: 'numeric' | 'text' }
	/** A count of related rows (e.g. `count(comments)`) */
	| { kind: 'relationalCount'; hop: ResolvedHop };

/**
 * Resolves a field path hop by hop, checking every part. `nodePath` is the full path of the node it starts from.
 * `usage` is what the path is for: a filter, a column (e.g. a sort), or the related rows of a `_some`/`_none`. It
 * picks the error for a function that doesn't fit its field: an invalid function for a column, an invalid filter key
 * otherwise.
 */
export function resolvePath(
	ctx: BuildContext,
	collection: string,
	path: string[],
	mode: PathMode,
	nodePath: string,
	usage: 'filter' | 'column' | 'related' = 'filter',
): ResolvedPath {
	const hops: ResolvedHop[] = [];
	let current = collection;

	const pathAt = (length: number) => [nodePath, ...path.slice(0, length)].filter(Boolean).join('.');

	// `followAt` marks a `$FOLLOW` hop, by where its target is reached
	const limit = (hop: ResolvedHop, followAt?: string): ResolvedHop => {
		if (mode !== 'user' || !ctx.rules) return hop;

		const cases = getHopCases(ctx, hop, followAt);
		assertCasesResolve(hop.to, cases);

		return { ...hop, cases };
	};

	for (let index = 0; index < path.length; index++) {
		const part = path[index]!;
		const isLast = index === path.length - 1;

		if (isImplicitRelation(part)) {
			const hop = followImplicitRelation(ctx, current, part, mode, pathAt(index + 1));
			hops.push(isLast && usage === 'related' ? hop : limit(hop, pathAt(index + 1)));
			current = hop.to;

			if (isLast) {
				if (usage === 'column' && mode === 'user') {
					const field = ctx.schema.collections[current]?.primary;
					assertQueryable({ collection: current, field, nodePath: pathAt(index + 1) }, ctx);
				}

				return { parts: [...path], hops, field: primaryKeyInfo(ctx, current), fn: null };
			}

			continue;
		}

		const [fieldPart, scope] = part.split(':') as [string, string | undefined];
		const json = extractFunctionName(fieldPart) === 'json' ? parseJsonFunction(fieldPart) : null;

		const { fieldName, functionName } = json
			? { fieldName: json.field, functionName: 'json' }
			: parseFilterKey(fieldPart);

		const info = ctx.schema.collections[current]!.fields[fieldName];

		if (!isLast) {
			// `count(tags).tag` would otherwise be read as `tags.tag`
			if (functionName) {
				if (usage === 'column') throw new InvalidQueryError({ reason: `Invalid function specified "${functionName}"` });
				throw new InvalidQueryError({ reason: `Invalid filter key "${fieldPart}" on "${current}"` });
			}

			if (mode === 'user') assertQueryable({ collection: current, field: fieldName, nodePath: pathAt(index) }, ctx);

			const hop = followRelation(ctx, current, fieldName, scope);

			if (!hop) {
				throw new InvalidQueryError({ reason: `"${current}.${fieldPart}" is not a relational field` });
			}

			if (mode === 'user' && hop.type === 'a2o') {
				assertQueryable({ collection: current, field: hop.collectionField, nodePath: pathAt(index) }, ctx);
				assertScopeAllowed({ relation: hop.relation, collection: hop.to, nodePath: pathAt(index + 1) });
			}

			checkHopTarget(ctx, hop.to, mode, pathAt(index + 1));
			hops.push(limit(withKeys(ctx, hop)));
			current = hop.to;
			continue;
		}

		if (!info) {
			if (mode === 'user') throw createFieldsForbiddenError(pathAt(index), current, [fieldName]);
			throw new InvalidQueryError({ reason: `Invalid filter key "${fieldPart}" on "${current}"` });
		}

		if (mode === 'user') assertQueryable({ collection: current, field: fieldName, nodePath: pathAt(index) }, ctx);

		if (functionName) {
			if (!(getFunctionsForType(info.type) as string[]).includes(functionName)) {
				if (usage === 'column') throw new InvalidQueryError({ reason: `Invalid function specified "${functionName}"` });
				throw new InvalidQueryError({ reason: `Invalid filter key "${fieldPart}" on "${current}"` });
			}

			if (json) {
				// Filters don't support json()
				if (usage !== 'column') {
					throw new InvalidQueryError({ reason: `Invalid filter key "${fieldPart}" on "${current}"` });
				}

				return { parts: [...path], hops, field: info, fn: { kind: 'json', path: json.path } };
			}

			const countHop =
				functionName === 'count' && info.type === 'alias' ? followRelation(ctx, current, fieldName) : null;

			if (countHop) {
				checkHopTarget(ctx, countHop.to, mode, [pathAt(index), fieldName].filter(Boolean).join('.'));

				return {
					parts: [...path],
					hops,
					field: info,
					fn: { kind: 'relationalCount', hop: limit(withKeys(ctx, countHop)) },
				};
			}

			return { parts: [...path], hops, field: info, fn: { kind: 'column', name: functionName } };
		}

		if (info.type === 'alias') {
			const hop = followRelation(ctx, current, fieldName);

			if (hop) {
				if (usage === 'column' && mode === 'user') {
					const field = ctx.schema.collections[hop.to]?.primary;
					assertQueryable({ collection: hop.to, field, nodePath: pathAt(index + 1) }, ctx);
				} else {
					checkHopTarget(ctx, hop.to, mode, pathAt(index + 1));
				}

				hops.push(usage === 'related' ? withKeys(ctx, hop) : limit(withKeys(ctx, hop)));

				return { parts: [...path], hops, field: primaryKeyInfo(ctx, hop.to), fn: null };
			}
		}

		return { parts: [...path], hops, field: info, fn: null };
	}

	throw new InvalidQueryError({ reason: 'Empty field path' });
}

/** A hop before its keys are read, one variant per relation type */
type UnkeyedHop = ResolvedHop extends infer Hop
	? Hop extends unknown
		? Omit<Hop, 'fromKey' | 'toKey' | 'keyColumns' | 'cases'> & { relation: Relation }
		: never
	: never;

/**
 * The hop through a relational field, without its keys, or null if the field isn't relational. An unscoped a2o field
 * throws.
 */
function followRelation(ctx: BuildContext, collection: string, field: string, scope?: string): UnkeyedHop | null {
	const knownRelation = getRelation(ctx.schema.relations, collection, field);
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
				throw new InvalidQueryError({
					reason: 'You have to provide a collection scope when sorting or filtering on a many-to-any item',
				});
			}

			return {
				type: 'a2o',
				from: collection,
				to: scope,
				collectionField: relation.meta!.one_collection_field!,
				textKey: isTextField(ctx, collection, relation.field),
				relation,
			};
		default:
			return null;
	}
}

/** Adds the hop's keys */
function withKeys(ctx: BuildContext, { relation, ...hop }: UnkeyedHop): ResolvedHop {
	const primary = (collection: string) => ctx.schema.collections[collection]!.primary;
	const target = { keyColumns: [primary(hop.to)], cases: [] };

	if (hop.type === 'm2o' || hop.type === 'a2o') {
		return { ...hop, fromKey: relation.field, toKey: primary(hop.to), ...target };
	}

	return { ...hop, fromKey: primary(hop.from), toKey: relation.field, ...target };
}

/**
 * The cases of the collection a user path's hop reaches. `followAt` marks a `$FOLLOW` hop, by where its target is
 * reached.
 */
export function getHopCases(ctx: BuildContext, hop: ResolvedHop, followAt?: string): ResolvedCase[] {
	const access = resolveCases(ctx, hop.to, []);

	if (followAt === undefined) return access.cases;

	const links = [hop.toKey, ...(hop.collectionField ? [hop.collectionField] : [])];
	const granting = getGuardedByAll(access, links);

	if (!granting) throw createFieldsForbiddenError(followAt, hop.to, links);

	return granting.length > 0 ? granting.map((index) => access.cases[index]!) : access.cases;
}

/**
 * Follows `$FOLLOW(collection, field)` and `$FOLLOW(collection, field, collectionField)`, whose link fields must exist.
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
		if (mode === 'user') assertQueryable({ collection: target, field: key, nodePath: targetAt }, ctx);
		else if (!ctx.schema.collections[target]!.fields[key]) {
			throw new InvalidQueryError({ reason: `Invalid filter key "${key}" on "${target}"` });
		}
	}

	const keys = {
		from: collection,
		to: target,
		fromKey: ctx.schema.collections[collection]!.primary,
		toKey: relation!.field,
		keyColumns: [ctx.schema.collections[target]!.primary],
		cases: [],
	};

	if (!collectionField) return { type: 'o2m', ...keys, collectionField: null };

	return { type: 'o2a', ...keys, collectionField, textKey: isTextField(ctx, target, relation!.field) };
}

function isTextField(ctx: BuildContext, collection: string, field: string): boolean {
	const type = ctx.schema.collections[collection]!.fields[field]!.type;
	return type === 'string' || type === 'text';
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

	assertQueryable({ collection, nodePath: targetAt }, ctx);
}

/** A field a path reads, and which of its tables holds it */
interface PathField {
	collection: string;
	field: string;
	/** `0` for the path's collection, `n` for the target of its nth hop */
	table: number;
}

/**
 * The fields a path reads, in order: the relational field of each hop, an a2o's collection field after it, then the
 * leaf. A `$FOLLOW` hop reads no field of the table it leaves, and a path that ends on a relation reads the related
 * primary key.
 */
export function getPathFields(collection: string, { parts, hops, field }: ResolvedPath): PathField[] {
	const fields = hops.flatMap((hop, table): PathField[] => {
		const part = parts[table]!;
		if (isImplicitRelation(part)) return [];

		const relational = { collection: hop.from, field: part.split(':')[0]!, table };
		if (hop.type !== 'a2o') return [relational];

		return [relational, { collection: hop.from, field: hop.collectionField, table }];
	});

	fields.push({ collection: hops.at(-1)?.to ?? collection, field: field.field, table: hops.length });

	return fields;
}

function primaryKeyInfo(ctx: BuildContext, collection: string): FieldOverview {
	const collectionOverview = ctx.schema.collections[collection]!;
	return collectionOverview.fields[collectionOverview.primary]!;
}
