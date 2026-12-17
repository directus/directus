import type { Query, Relation } from '@directus/types';
import { isEmpty } from 'lodash-es';
import type { BuildContext } from '../build-ast.js';
import { getAllowedFields } from '../utils/get-allowed-fields.js';
import { getDeepQuery } from '../utils/get-deep-query.js';
import type { BuildNodeInput } from './build-node.js';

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
export function getDefaultSort(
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
