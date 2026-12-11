import type { Query, SchemaOverview } from '@directus/types';
import { cloneDeep, isEmpty, uniq } from 'lodash-es';
import type { AST } from '../../types/index.js';
import { parseFields } from './lib/parse-fields.js';
import { getDefaultSort } from './utils/get-default-sort.js';

export interface GetAstFromQueryOptions {
	collection: string;
	query: Query;
	/**
	 * Include versions of the items, for versioned collections
	 */
	versioned?: boolean | undefined;
}

export interface GetAstFromQueryContext {
	schema: SchemaOverview;
}

/**
 * First step of reading data: turns a collection + query into an AST.
 * Resolves the requested fields (wildcards, aliases, functions, nested relations) into a tree of nodes,
 * each holding the query for its level. With `versioned`, each level splits off its version system fields into a
 * version node, and relations get the column that links them to versions.
 * Performs no permission checks: wildcards expand to every field and relations are included regardless of access.
 * The result has to go through `validateAst` before `runAst`, which drops what the user can't read.
 */
export function getAstFromQuery(options: GetAstFromQueryOptions, context: GetAstFromQueryContext): AST {
	options.query = cloneDeep(options.query);

	let fields = options.query.fields ?? ['*'];

	/**
	 * When using aggregate functions, you can't have any other regular fields
	 * selected. This makes sure you never end up in a non-aggregate fields selection error
	 */
	if (!isEmpty(options.query.aggregate)) {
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

	if (options.versioned) delete options.query.version;

	const ast: AST = {
		type: 'root',
		name: options.collection,
		query: options.query,
		children: [],
		cases: [],
	};

	if (options.versioned) ast.versioned = true;

	const deep = options.query.deep || {};

	// Prevent fields/deep from showing up in the query object in further use
	delete options.query.fields;
	delete options.query.deep;

	if (options.query.sort == null) {
		options.query.sort = getDefaultSort({ collection: options.collection, query: options.query }, context);
		if (!options.query.group?.[0]) ast.defaultSort = true;
	}

	// When no group by is supplied, but an aggregate function is used, only a single row will be
	// returned. In those cases, we'll ignore the sort field altogether
	if (options.query.aggregate && Object.keys(options.query.aggregate).length && !options.query.group?.[0]) {
		delete options.query.sort;
	}

	ast.children = parseFields(
		{
			parentCollection: options.collection,
			fields,
			query: options.query,
			deep,
			versioned: options.versioned,
		},
		context,
	);

	return ast;
}
