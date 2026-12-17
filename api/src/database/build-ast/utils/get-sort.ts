import type { Query, Relation } from '@directus/types';
import type { BuildContext } from '../build-ast.js';
import { getAllowedFields } from './get-allowed-fields.js';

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
 * 3. The relation's sort field, else the collection's sort field, else its primary key, when the read rules allow it.
 * 4. The first field the read rules allow that isn't an alias, as alias fields have no column to sort by.
 *
 * @returns The sort, or `null` when the read rules allow no field to sort by
 */
export function getSort({ collection, sort, relation, group }: GetSortOptions, ctx: BuildContext): string[] | null {
	if (sort) return sort;
	if (group?.[0]) return [group[0]];

	const { sortField, primary, fields } = ctx.schema.collections[collection]!;
	const field = relation?.meta?.sort_field || sortField || primary;
	const allowedFields = getAllowedFields(ctx, collection);

	if (!allowedFields || allowedFields.has('*') || allowedFields.has(field)) return [field];

	const firstColumn = [...allowedFields].find((name) => fields[name]?.type !== 'alias');

	return firstColumn ? [firstColumn] : null;
}
