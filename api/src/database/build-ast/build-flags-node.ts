import { uniq } from 'lodash-es';
import { createFieldsForbiddenError } from '../../permissions/utils/create-error.js';
import type { BuildContext, SystemQuery } from './build-ast.js';
import { type ASTNode, type FieldNode, resolveColumns, resolveNodeCases } from './lib/build-node.js';
import { withSystemFilter } from './lib/resolve-filter.js';
import { assertQueryable } from './utils/assert-queryable.js';
import { getAllowedFields } from './utils/get-allowed-fields.js';

/**
 * Builds the root node for `validateItemAccess`. Every field, o2m aliases included, is selected as a plain column and
 * read as a flag. The checks use whichever action's rules are in `ctx.rules.read`. The system query isn't checked.
 */
export function buildFlagsNode(
	input: { collection: string; fields: string[]; systemQuery: SystemQuery | null; limit: number },
	ctx: BuildContext,
): ASTNode {
	const { collection, systemQuery, limit } = input;

	assertQueryable({ collection, nodePath: '' }, ctx);

	const collectionOverview = ctx.schema.collections[collection]!;
	const fields = uniq(input.fields);

	const missing = fields.filter((field) => !collectionOverview.fields[field]);
	if (missing.length > 0) throw createFieldsForbiddenError('', collection, missing);

	const allowed = getAllowedFields(ctx, collection);
	const forbidden = !allowed || allowed.has('*') ? [] : fields.filter((field) => !allowed.has(field));
	if (forbidden.length > 0) throw createFieldsForbiddenError('', collection, forbidden);

	const fieldNodes: FieldNode[] = fields.map((field) => ({
		type: 'field',
		fieldKey: field,
		field,
		fn: null,
		resultKey: field,
		guardedBy: [],
	}));

	const cases = ctx.rules ? resolveNodeCases(ctx, collection, fieldNodes) : [];

	return {
		collection,
		keyColumns: [collectionOverview.primary],
		columns: resolveColumns(ctx, { collection, query: { fields } }, fieldNodes),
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
		outputPaths: [],
		aliasMap: {},
	};
}
