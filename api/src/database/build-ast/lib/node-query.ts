import type { Query, Relation } from '@directus/types';
import { isEmpty, uniq } from 'lodash-es';
import type { BuildContext } from '../build-ast.js';
import { getAllowedFields } from '../utils/get-allowed-fields.js';
import { getDeepQuery } from '../utils/get-deep-query.js';
import type { BuildNodeInput } from './build-node.js';

/**
 * The root node's query, with its defaults: `fields` default to `*`, an aggregate empties them and a group replaces
 * them, and the default sort applies unless an aggregate without a group returns a single row.
 */
export function rootQuery(ctx: BuildContext, collection: string, query: Query): Query & { fields: string[] } {
	const isAggregate = Object.keys(query.aggregate || {}).length > 0;
	let fields = query.fields ?? ['*'];

	// Aggregates can't be mixed with regular fields, and a group replaces the requested fields
	if (isAggregate) fields = [];
	if (query.group) fields = query.group;

	const root: Query & { fields: string[] } = { ...query, fields: uniq(fields) };

	// An aggregate without a group returns a single row, so the sort is ignored
	if (isAggregate && !query.group?.[0]) {
		delete root.sort;
	} else {
		root.sort = query.sort ?? getDefaultSort(ctx, collection, { group: query.group });
	}

	return root;
}

/**
 * A nested node's query, from the parent query's `deep` entry for it (`field:collection` for an a2o). An o2m child gets
 * the default sort and its foreign key first in `group`, and an a2o child an empty `alias` when it sets none.
 */
export function childQuery(
	ctx: BuildContext,
	parentQuery: Query,
	deepKey: string,
	parent: NonNullable<BuildNodeInput['parent']>,
	fields: string[],
): Query & { fields: string[] } {
	const deep: Record<string, any> = parentQuery.deep ?? {};
	const backlink = parentQuery.backlink !== false;

	if (parent.type === 'a2o') {
		const collectionDeep = deep[deepKey];
		const query = getDeepQuery(collectionDeep || {});

		return { ...query, alias: isEmpty(query['alias']) ? {} : query['alias'], fields, deep: collectionDeep, backlink };
	}

	const childDeep = deep[deepKey] || {};
	const query: Query = getDeepQuery(childDeep);

	if (parent.type === 'o2m') {
		const { relation } = parent;

		if (!query.sort) query.sort = getDefaultSort(ctx, relation.collection, { relation });

		// Group by the foreign key first so grouped rows can be nested under their parent
		if (query.group && query.group[0] !== relation.field) query.group = [relation.field, ...query.group];
	}

	return { ...query, fields, deep: childDeep, backlink };
}

/**
 * The default sort: the relation's sort field, else the collection's sort field, else its primary key. Falls back to
 * the first allowed field when that one isn't allowed, and uses the first group field when grouping.
 */
function getDefaultSort(
	ctx: BuildContext,
	collection: string,
	{ relation, group }: { relation?: Relation; group?: Query['group'] },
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
