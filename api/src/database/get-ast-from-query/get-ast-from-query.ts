import type { Accountability, Query, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { cloneDeep, isEmpty, uniq } from 'lodash-es';
import type { AST } from '../../types/index.js';
import { assertVersionedAliases, getVersionedNode, splitVersionFields } from '../../versioning/query.js';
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
 * each holding the query for its level. With `versioning`, each level splits off its version system fields and is
 * marked as versioned, with the shadow tables its query reads from.
 * Performs no permission checks; the result is meant to go through `validateAst` before `runAst`.
 */
export async function getAstFromQuery(options: GetAstFromQueryOptions, context: GetAstFromQueryContext): Promise<AST> {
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
	let versionFields: string[] | undefined;

	if (options.versioning) {
		const split = splitVersionFields(fields);
		fields = split.fields;
		versionFields = split.versionFields;
		delete options.query.version;
	}

	const ast: AST = {
		type: 'root',
		name: options.collection,
		query: options.query,
		children: [],
		cases: [],
	};

	if (versionFields) {
		assertVersionedAliases(options.collection, options.query, context.schema);
		ast.versioning = getVersionedNode(versionFields, null, context);
	}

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
			versioning: options.versioning,
		},
		context,
	);

	return ast;
}
