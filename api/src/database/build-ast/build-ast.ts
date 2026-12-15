import type { Query, SchemaOverview } from '@directus/types';
import { cloneDeep, isEmpty, uniq } from 'lodash-es';
import type { Access } from '../../permissions/types.js';
import type { AST } from '../../types/index.js';
import { parseFields } from './lib/parse-fields.js';
import { getSort } from './utils/get-sort.js';

export interface BuildAstOptions {
	collection: string;
	query: Query;
	/**
	 * Include versions of the items, for versioned collections
	 */
	versioned?: boolean | undefined;
}

export interface BuildAstContext {
	schema: SchemaOverview;
	access: Access | null;
}

/**
 * Turns a query into an AST, the first step of reading data. The requested fields
 * are resolved into a tree of nodes, each holding the query of its level.
 *
 * Wildcards only expand to readable fields and relations to collections without read access are skipped, all other
 * permissions are checked by `validateAst`, which must run before `runAst`.
 *
 * @returns The root node, without `fields` and `deep` in its query as they're resolved into its children
 */
export function buildAst(options: BuildAstOptions, context: BuildAstContext): AST {
	const { fields: requestedFields, deep, ...query } = cloneDeep(options.query);

	let fields = requestedFields ?? ['*'];

	// Aggregates can't be selected alongside regular fields
	if (!isEmpty(query.aggregate)) {
		fields = [];
	}

	// Grouped queries can only select the grouped fields
	if (query.group) {
		fields = query.group;
	}

	fields = uniq(fields);

	const versioned = options.versioned ?? false;

	if (versioned) delete query.version;

	const ast: AST = {
		type: 'root',
		name: options.collection,
		query,
		children: [],
		cases: [],
		versioned,
	};

	// Ungrouped aggregates return a single row, so there's nothing to sort
	if (!isEmpty(query.aggregate) && isEmpty(query.group)) {
		delete query.sort;
	} else {
		query.sort = getSort({ collection: options.collection, query, versioned }, context);
	}

	ast.children = parseFields(
		{ collection: options.collection, query: { ...query, fields, deep: deep ?? {} }, versioned },
		context,
	);

	return ast;
}
