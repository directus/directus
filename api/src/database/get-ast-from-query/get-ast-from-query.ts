import type { Accountability, Query, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { cloneDeep, uniq } from 'lodash-es';
import type { AST } from '../../types/index.js';
import { annotateVersionedNodes, rewriteVersionedQuery, splitVersionFields } from '../../versioning/query.js';
import { parseFields } from './lib/parse-fields.js';
import { getAllowedSort } from './utils/get-allowed-sort.js';

export interface GetAstFromQueryOptions {
	collection: string;
	query: Query;
	accountability: Accountability | null;
	/**
	 * Include versions of the items, for versioned collections
	 */
	versioning?: boolean | undefined;
}

export interface GetAstFromQueryContext {
	knex: Knex;
	schema: SchemaOverview;
}

/**
 * First step of reading data: turns a collection + query into an AST.
 * Resolves the requested fields (wildcards, aliases, functions, nested relations) into a tree of nodes,
 * each holding the query for its level. With `versioning`, version system fields are split off the requested fields
 * and the nodes are annotated with the shadow tables their query reads from.
 * Performs no permission checks; the result is meant to go through `validateAst` before `runAst`.
 */
export async function getAstFromQuery(options: GetAstFromQueryOptions, context: GetAstFromQueryContext): Promise<AST> {
	options.query = cloneDeep(options.query);

	let fields = ['*'];

	if (options.query.fields) {
		fields = options.query.fields;
	}

	/**
	 * When using aggregate functions, you can't have any other regular fields
	 * selected. This makes sure you never end up in a non-aggregate fields selection error
	 */
	if (Object.keys(options.query.aggregate || {}).length > 0) {
		fields = [];
	}

	/**
	 * Similarly, when grouping on a specific field, you can't have other non-aggregated fields.
	 * The group query will override the fields query
	 */
	if (options.query.group) {
		fields = options.query.group;
	}

	fields = uniq(fields);

	// Version system fields are returned under `directus_version` of each level instead of being selected
	const versionFields = options.versioning ? splitVersionFields(context.schema, options.collection, fields) : null;

	if (versionFields) {
		fields = versionFields.fields;
		delete options.query.version;
	}

	// Taken before the default sort is added, which doesn't require access to the shadow table of the root
	const rootShadows = versionFields ? rewriteVersionedQuery(options.collection, options.query, context).shadows : null;

	const ast: AST = {
		type: 'root',
		name: options.collection,
		query: options.query,
		children: [],
		cases: [],
	};

	const deep = options.query.deep || {};

	// Prevent fields/deep from showing up in the query object in further use
	delete options.query.fields;
	delete options.query.deep;

	options.query.sort ??= await getAllowedSort(options, context);

	// When no group by is supplied, but an aggregate function is used, only a single row will be
	// returned. In those cases, we'll ignore the sort field altogether
	if (options.query.aggregate && Object.keys(options.query.aggregate).length && !options.query.group?.[0]) {
		delete options.query.sort;
	}

	ast.children = await parseFields(
		{
			parentCollection: options.collection,
			fields,
			query: options.query,
			deep,
			accountability: options.accountability,
		},
		context,
	);

	if (versionFields) annotateVersionedNodes(ast, rootShadows!, versionFields, context);

	return ast;
}
