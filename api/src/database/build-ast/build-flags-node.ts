import { uniq } from 'lodash-es';
import { assertCollectionActiveWithRules } from '../../permissions/modules/assert-collection-active/assert-collection-active.js';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../permissions/utils/create-error.js';
import type { BuildContext, SystemQuery } from './build-ast.js';
import { type FieldTreeNode, resolveColumns, type ResolvedNode, resolveNodeCases } from './lib/build-node.js';
import { getAllowedFields } from './lib/get-allowed-fields.js';
import { withSystemFilter } from './lib/resolve-filter.js';

/**
 * Builds the root node for `validateItemAccess`. Every field, o2m aliases included, is selected as a plain column and
 * read as a flag. The checks use whichever action's rules are in `ctx.rules.read`. The system query isn't checked.
 */
export function buildFlagsNode(
	input: { collection: string; fields: string[]; systemQuery: SystemQuery | null; limit: number },
	ctx: BuildContext,
): ResolvedNode {
	const { collection, systemQuery, limit } = input;
	const collectionOverview = ctx.schema.collections[collection]!;
	const fields = uniq(input.fields);

	assertCollectionActiveWithRules({ collection, rules: ctx.rules }, ctx);

	const missing = fields.filter((field) => !collectionOverview.fields[field]);
	if (missing.length > 0) throw createFieldsForbiddenError('', collection, missing);

	const allowed = getAllowedFields(ctx, collection);

	if (allowed) {
		if (!ctx.rules!.read.has(collection)) throw createCollectionForbiddenError('', collection);

		const forbidden = allowed.has('*') ? [] : fields.filter((field) => !allowed.has(field));
		if (forbidden.length > 0) throw createFieldsForbiddenError('', collection, forbidden);
	}

	const children: FieldTreeNode[] = fields.map((field) => ({
		type: 'field',
		name: field,
		fieldKey: field,
		guardedBy: [],
		aliased: false,
	}));

	const cases = ctx.rules ? resolveNodeCases(ctx, collection, children) : [];

	return {
		collection,
		keyColumns: [collectionOverview.primary],
		columns: resolveColumns(ctx, { collection, query: {} }, children),
		relations: [],
		query: {
			filter: withSystemFilter(ctx, collection, null, systemQuery),
			sort: null,
			search: null,
			group: null,
			aggregates: null,
			limit,
			offset: null,
			page: null,
		},
		cases,
		output: [],
		aliasMap: {},
	};
}
