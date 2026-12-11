import type { Query, Relation, SchemaOverview } from '@directus/types';

export type GetDefaultSortOptions = {
	collection: string;
	query?: Query;
	relation?: Relation;
};

/**
 * Sort of a collection read that doesn't request one. Doesn't check permissions, `validateAst` replaces a field the user
 * can't read, see `AST['defaultSort']`.
 */
export function getDefaultSort(options: GetDefaultSortOptions, context: { schema: SchemaOverview }): string[] {
	// When group by is used, default to the first column provided in the group by clause
	if (options.query?.group?.[0]) return [options.query.group[0]];

	const collection = context.schema.collections[options.collection]!;

	return [options.relation?.meta?.sort_field ?? collection.sortField ?? collection.primary];
}
