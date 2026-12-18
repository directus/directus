import { getRelation } from '@directus/utils';
import { extractFunctionName } from '../../../utils/extract-function-name.js';
import { parseFilterKey } from '../../../utils/parse-filter-key.js';
import { parseJsonFunction } from '../../helpers/fn/json/parse-function.js';
import type { BuildContext } from '../build-ast.js';
import { getAllowedFields } from '../utils/get-allowed-fields.js';
import { isRelationTraversable } from '../utils/is-relation-traversable.js';
import type { BuildNodeInput } from './build-node.js';

/**
 * Expands wildcards against the read rules. `*` becomes the allowed fields, then the aliases of allowed fields.
 * `*.rest` becomes each traversable relational field with the rest of the path, then the other allowed fields, then
 * the same aliases, an alias of a relational field taking the rest of the path. Allowed fields are in schema order,
 * without an o2m that can't be followed, which has no column. When no rule allows a field, nothing is read, wildcard
 * or not.
 */
export function expandWildcards(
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
		const relation = getRelation(ctx.schema.relations, collection, field);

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
