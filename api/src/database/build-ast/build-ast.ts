import type { Query, SchemaOverview } from '@directus/types';
import { cloneDeep, isEmpty, uniq } from 'lodash-es';
import type { RawAccess } from '../../permissions/types.js';
import { createCollectionForbiddenError } from '../../permissions/utils/create-error.js';
import type { AST } from '../../types/index.js';
import { parseFields } from './lib/parse-fields.js';
import { getSort } from './utils/get-sort.js';

export interface BuildAstOptions {
	collection: string;
	query: Query;
}

export interface BuildAstContext {
	schema: SchemaOverview;
	access: RawAccess | null;
}

/**
 * Turns a query into an AST, the first step of reading data. The requested fields
 * are resolved into a tree of nodes, each holding the query of its level.
 *
 * Wildcards only expand to readable fields and relations to collections without read access are skipped, all other
 * permissions are checked by `validateAst`, which must run before `runAst`.
 *
 * @throws {ForbiddenError} For `version: true` on a collection without versioning
 * @returns The AST
 */
export function buildAst(options: BuildAstOptions, context: BuildAstContext): AST {
	const { fields: requestedFields, deep, version, ...query } = cloneDeep(options.query);

	const versioned = version === true;

	if (versioned && !context.schema.collections[options.collection]?.versioned) {
		// TODO-CEW: Add a version flag to createCollectionForbiddenError so the reason mentions it may not be versioned
		throw createCollectionForbiddenError('', options.collection);
	}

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
