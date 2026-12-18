import type { Query } from '@directus/types';
import { isEmpty } from 'lodash-es';
import type { BuildContext } from '../build-ast.js';
import { getDeepQuery } from '../utils/get-deep-query.js';
import { getSort } from '../utils/get-sort.js';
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

		// As at the root: a grouped query sorts by its first group field, and an aggregate without one returns one row
		if (!isEmpty(query.aggregate) && !query.group) {
			delete query.sort;
		} else {
			query.sort = getSort({ collection: relation.collection, sort: query.sort, relation, group: query.group }, ctx);
		}

		// Group by the foreign key first so grouped rows can be nested under their parent
		if (query.group && query.group[0] !== relation.field) query.group = [relation.field, ...query.group];
	}

	return { ...query, fields, deep: childDeep, backlink };
}
