import type { Query, Relation } from '@directus/types';
import { isEmpty } from 'lodash-es';
import type { GetAstFromQueryContext } from '../get-ast-from-query.js';

export type GetSortOptions = {
	collection: string;
	sort?: Query['sort'] | undefined;
	group?: Query['group'] | undefined;
	relation?: Relation | undefined;
};

/**
 * Sort of a collection read, the requested one or a default. Doesn't check permissions, `validateAst` replaces a field
 * the user can't read when `defaultSort` is set, see `AST['defaultSort']`.
 */
export function getSort(options: GetSortOptions, context: GetAstFromQueryContext): string[] {
	if (options.sort != null) return options.sort;

	// A grouped query can only be sorted by a grouped column. Not a default sort: the group fields are requested
	// fields, so their permissions are validated, and `validateAst` must not swap it for an ungrouped field.
	if (!isEmpty(options.group)) return [options.group![0]!];

	const collection = context.schema.collections[options.collection]!;

	return [options.relation?.meta?.sort_field ?? collection.sortField ?? collection.primary];
}
