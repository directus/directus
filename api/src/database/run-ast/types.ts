import type { Accountability, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import type { Access } from '../../permissions/types.js';

export interface RunAstOptions {
	/**
	 * Whether to strip out the fields that were only added to nest the items, f.e. keys. Defaults to `true`
	 */
	stripNonRequested?: boolean;
}

export interface RunAstContext {
	schema: SchemaOverview;
	knex: Knex;
	/**
	 * Access the AST was validated with, see `validateAst`. `null` for full access
	 */
	access: Access | null;
	/**
	 * Only for the payload transforms, which decrypt encrypted fields for the system (`null`) only
	 */
	accountability: Accountability | null;
}
