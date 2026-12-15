import type { Query, Relation } from '@directus/types';
import { isEmpty } from 'lodash-es';
import { getCollectionFromSchema } from '../../../utils/schema/get-collection-from-schema.js';
import { withShadowCollection } from '../../../versioning/schema.js';
import type { GetAstFromQueryContext } from '../get-ast-from-query.js';

export type GetSortOptions = {
	collection?: string | undefined;
	query?: Pick<Query, 'sort' | 'group'> | undefined;
	relation?: Relation | undefined;
	/** Read access to the shadow table of the collection grants reading its fields as well */
	versioned?: boolean | undefined;
};

/**
 * Resolves the sort fields for a collection.
 *
 * Explicitly requested sort fields are preserved as-is. For grouped queries, the first group field is used.
 * Otherwise, the default sort field is selected in the following order:
 * 1. The relation's `sort_field`.
 * 2. The collection's `sortField`.
 * 3. The collection's primary key.
 *
 * If the default sort field is not readable, the first readable non-alias field is used instead.
 * When no readable field is available, no sort is selected.
 *
 * @returns The resolved sort fields, or `null` if no readable field is available.
 */
export function getSort(options: GetSortOptions, context: GetAstFromQueryContext): string[] | null {
	const { sort, group } = options.query ?? {};

	if (sort) return sort;

	// A grouped query can only be sorted by a grouped column
	if (!isEmpty(group)) return [group![0]!];

	const collection = getCollectionFromSchema(context.schema, options.collection);
	const sortField = options.relation?.meta?.sort_field ?? collection.sortField ?? collection.primary;

	if (context.access === null) return [sortField];

	const grantedBy = options.versioned
		? withShadowCollection(context.schema, collection.collection)
		: [collection.collection];

	const rules = grantedBy.flatMap((key) => context.access?.get(key)?.read ?? []);
	const canRead = (field: string) => rules.some((rule) => rule.fields.has('*') || rule.fields.has(field));

	if (canRead(sortField)) return [sortField];

	// Alias fields have no column to sort by
	const readableField = Object.keys(collection.fields).find(
		(field) => !collection.fields[field]!.alias && canRead(field),
	);

	return readableField ? [readableField] : null;
}
