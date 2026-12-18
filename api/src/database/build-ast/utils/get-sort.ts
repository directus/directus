import type { FieldOverview, Query, Relation } from '@directus/types';
import type { BuildContext } from '../build-ast.js';
import { isAllowedOnAllItems } from '../lib/resolve-cases.js';

export interface GetSortOptions {
	/** The collection the sort applies to */
	collection: string;
	/** The requested sort */
	sort?: Query['sort'];
	/** The relation the collection was reached through, for its sort field */
	relation?: Relation;
	/** The requested group, sorted by its first field when there's no requested sort */
	group?: Query['group'];
}

/**
 * Get the fields a node's query sorts by, from the first of these that applies:
 *
 * 1. The requested sort.
 * 2. The first field of the requested group.
 * 3. The relation's sort field, else the collection's sort field, else its primary key, when the read rules allow.
 * 4. The first field the read rules allow that is sortable
 *
 * @returns The sort, or `null` when the read rules allow no field to sort by
 */
export function getSort({ collection, sort, relation, group }: GetSortOptions, ctx: BuildContext): string[] | null {
	if (sort) return sort;
	if (group?.[0]) return [group[0]];

	const { sortField, primary, fields } = ctx.schema.collections[collection]!;
	const field = relation?.meta?.sort_field || sortField || primary;

	if (isAllowedOnAllItems(ctx, collection, field)) return [field];

	const firstSortable = Object.keys(fields).find((name) => {
		if (!isAllowedOnAllItems(ctx, collection, name)) return false;

		const type = fields[name]?.type;
		return isSortable(fields[name]!) && type !== 'json' && type !== 'unknown' && !type?.startsWith('geometry');
	});

	return firstSortable ? [firstSortable] : null;
}

export function isSortable({ type, special }: FieldOverview): boolean {
	return type !== 'alias' && type !== 'hash' && !special.includes('conceal') && !special.includes('encrypt');
}
