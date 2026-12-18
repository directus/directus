import type { PrimaryKey } from '@directus/types';
import { uniq } from 'lodash-es';
import { createFieldsForbiddenError } from '../../permissions/utils/create-error.js';
import type { BuildContext } from './build-ast.js';
import type { ASTNode, ResolvedColumn } from './lib/build-node.js';
import { resolveFilter } from './lib/resolve-filter.js';
import { resolveNodeCases } from './lib/resolve-node-cases.js';
import { assertQueryable } from './utils/assert-queryable.js';
import { getAllowedFields } from './utils/get-allowed-fields.js';

/**
 * Builds the root node for `validateItemAccess`. Every field, o2m aliases included, is selected as a plain column and
 * read as a flag. The checks use whichever action's rules are in `ctx.rules.read`. `keys` limits the read to those
 * items without needing access to the primary key.
 */
export function buildFlagsNode(
	input: { collection: string; fields: string[]; keys: PrimaryKey[] | null; limit: number },
	ctx: BuildContext,
): ASTNode {
	const { collection, keys, limit } = input;

	assertQueryable({ collection, nodePath: '' }, ctx);

	const collectionOverview = ctx.schema.collections[collection]!;
	const fields = uniq(input.fields);

	const missing = fields.filter((field) => !collectionOverview.fields[field]);
	if (missing.length > 0) throw createFieldsForbiddenError('', collection, missing);

	const allowed = getAllowedFields(ctx, collection);
	const forbidden = !allowed || allowed.has('*') ? [] : fields.filter((field) => !allowed.has(field));
	if (forbidden.length > 0) throw createFieldsForbiddenError('', collection, forbidden);

	// The primary key is injected after the fields when they don't include it
	const selected = fields.includes(collectionOverview.primary) ? fields : [...fields, collectionOverview.primary];

	const columns = selected.map(
		(field): ResolvedColumn => ({
			fieldKey: field,
			field: collectionOverview.fields[field]!,
			fn: null,
			as: field,
			guardedBy: [],
		}),
	);

	const guarded = fields.map((field, index) => ({ name: field, reads: [], target: columns[index]! }));
	const cases = ctx.rules ? resolveNodeCases(ctx, collection, guarded, '') : [];

	return {
		collection,
		keyColumns: [collectionOverview.primary],
		columns,
		relations: [],
		query: {
			filter: keys
				? resolveFilter(ctx, collection, { [collectionOverview.primary]: { _in: keys } }, 'system', '')
				: null,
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
