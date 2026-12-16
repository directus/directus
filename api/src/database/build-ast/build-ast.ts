import type { Query, SchemaOverview } from '@directus/types';
import { cloneDeep, uniq } from 'lodash-es';
import { assertCollectionActiveWithRules } from '../../permissions/modules/assert-collection-active/assert-collection-active.js';
import type { Rules } from '../../permissions/modules/fetch-rules/fetch-rules.js';
import { createCollectionForbiddenError } from '../../permissions/utils/create-error.js';
import { buildNode, getDefaultSort, type ResolvedNode } from './lib/build-node.js';
import { withSystemFilter } from './lib/resolve-filter.js';

export interface BuildContext {
	schema: SchemaOverview;
	/** `null` means full access */
	rules: Rules<'read'> | null;
}

/** Query parts written by server code. They skip permission checks, so their values must never come from the request. */
export type SystemQuery = Pick<Query, 'filter'>;

/**
 * Resolves and checks a read query against the schema and read rules, without touching the database. Throws if the
 * query asks for something that doesn't exist or isn't allowed. The system query's filter is ANDed with the query's
 * filter.
 */
export function buildAst(
	input: { collection: string; query: Query; systemQuery?: SystemQuery | null },
	context: BuildContext,
): ResolvedNode {
	const ctx: BuildContext = { schema: context.schema, rules: context.rules };
	const { collection } = input;

	assertCollectionActiveWithRules({ collection, rules: ctx.rules }, ctx);

	if (ctx.rules && !ctx.rules.read.has(collection)) {
		throw createCollectionForbiddenError('', collection);
	}

	const query = cloneDeep(input.query);

	let fields = query.fields ?? ['*'];

	// Aggregates can't be mixed with regular fields, and a group replaces the requested fields
	if (Object.keys(query.aggregate || {}).length > 0) fields = [];
	if (query.group) fields = query.group;

	fields = uniq(fields);

	const deep = query.deep || {};

	delete query.fields;
	delete query.deep;

	query.sort ??= getDefaultSort(ctx, collection, { group: query.group });

	// An aggregate without a group returns a single row, so the sort is ignored
	if (query.aggregate && Object.keys(query.aggregate).length && !query.group?.[0]) {
		delete query.sort;
	}

	const { node } = buildNode(ctx, { collection, fields, query, deep, backlink: query.backlink, at: '' });

	node.query.filter = withSystemFilter(ctx, collection, node.query.filter, input.systemQuery);

	return node;
}
