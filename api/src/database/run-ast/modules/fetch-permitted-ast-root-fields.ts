import type { SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { cloneDeep } from 'lodash-es';
import type { ActionRules } from '../../../permissions/types.js';
import type { AST } from '../../../types/ast.js';
import { getDBQuery } from '../lib/get-db-query.js';
import { parseCurrentLevel } from '../lib/parse-current-level.js';

type FetchPermittedAstRootFieldsOptions = {
	schema: SchemaOverview;
	knex: Knex;
	/** Rules of the action the cases were injected for */
	rules: ActionRules | null;
};

/**
 * Fetch the permitted top level fields of a given root type AST using a case/when query that is constructed the
 * same way as `runAst` but only returns flags (1/null) instead of actual field values.
 */
export async function fetchPermittedAstRootFields(
	originalAST: AST,
	{ schema, knex, rules }: FetchPermittedAstRootFieldsOptions,
) {
	const ast = cloneDeep(originalAST);

	const { name: collection, children, cases, query } = ast;

	// Retrieve the database columns to select in the current AST
	const { fieldNodes } = await parseCurrentLevel(schema, collection, children, query);

	return getDBQuery(
		{
			table: collection,
			fieldNodes,
			o2mNodes: [],
			query,
			cases,
			rules,
			permissionsOnly: true,
		},
		{ schema, knex },
	);
}
