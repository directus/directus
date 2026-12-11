import type { Query, Relation, SchemaOverview } from '@directus/types';
import { isEmpty } from 'lodash-es';

export type GetSortOptions = {
	collection: string;
	sort?: Query['sort'] | undefined;
	group?: Query['group'] | undefined;
	relation?: Relation | undefined;
};

export type GetSortResult = {
	sort: string[];
	/** See `AST['defaultSort']` */
	defaultSort: boolean;
};

/**
 * Sort of a collection read, the requested one or a default. Doesn't check permissions, `validateAst` replaces a field
 * the user can't read when `defaultSort` is set, see `AST['defaultSort']`.
 */
export function getSort(options: GetSortOptions, context: { schema: SchemaOverview }): GetSortResult {
	if (options.sort != null) return { sort: options.sort, defaultSort: false };

	// A grouped query can only be sorted by a grouped column. Not a default sort: the group fields are requested
	// fields, so their permissions are validated, and `validateAst` must not swap it for an ungrouped field.
	if (!isEmpty(options.group)) return { sort: [options.group![0]!], defaultSort: false };

	const collection = context.schema.collections[options.collection]!;

	return {
		sort: [options.relation?.meta?.sort_field ?? collection.sortField ?? collection.primary],
		defaultSort: true,
	};
}
