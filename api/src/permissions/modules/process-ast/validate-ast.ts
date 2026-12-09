import type { Accountability, PermissionsAction } from '@directus/types';
import type { AST } from '../../../types/ast.js';
import { isAdmin } from '../../../utils/is-admin.js';
import { fetchPermissions } from '../../lib/fetch-permissions.js';
import { fetchPolicies } from '../../lib/fetch-policies.js';
import type { Context } from '../../types.js';
import { assertCollectionActive } from '../assert-collection-active/assert-collection-active.js';
import { collectionsInFieldMap, getFieldsByPath } from './lib/fields-by-path.js';
import { injectCases } from './lib/inject-cases.js';
import { validatePathExistence } from './utils/validate-path/validate-path-existence.js';
import { validatePathPermissions } from './utils/validate-path/validate-path-permissions.js';

export interface ValidateAstOptions {
	ast: AST;
	action: PermissionsAction;
	accountability: Accountability | null;
}

/**
 * Second step of reading data: validates an AST from `getAstFromQuery` against the schema and the
 * accountability's permissions, before it is executed with `runAst`.
 * Throws if a requested field doesn't exist, a traversed collection is inactive, or access is missing
 * (including read access to the shadow tables of versioned nodes and the fields their filters read from them).
 * For non-admins, also injects the permission rules as `cases` into the AST, which `runAst` uses to
 * restrict rows and null out fields the user may not see. Mutates and returns the given AST.
 */
export async function validateAst(options: ValidateAstOptions, context: Context) {
	const { ast, action, accountability } = options;
	const fieldMap = getFieldsByPath(ast, context);
	const collections = collectionsInFieldMap(fieldMap);

	// Every collection the query traverses into has to be active, not just the one it is addressed at.
	// Shadow tables aren't collections of the schema, so they have no active state of their own.
	for (const { collection, shadow } of fieldMap.values()) {
		if (shadow) continue;

		await assertCollectionActive({ accountability, action, collection }, context);
	}

	for (const [path, { collection, action, read, shadow }] of fieldMap) {
		if (shadow) continue;

		validatePathExistence(path, collection, new Set([...(action ?? []), ...(read ?? [])]), context.schema);
	}

	if (isAdmin(accountability)) return ast;

	const policies = await fetchPolicies(accountability, context);

	const fetchFor = (action: PermissionsAction) =>
		fetchPermissions({ action, policies, collections, accountability }, context);

	const permissions = await fetchFor(action);
	const readPermissions = action === 'read' ? permissions : await fetchFor('read');

	for (const [key, { collection, action, read, shadow }] of fieldMap) {
		// Errors of shadow tables name the level that reads them, whose path is the key without the shadow table
		const path = shadow ? key.split('.').slice(0, -1).join('.') : key;

		if (action) validatePathPermissions(path, permissions, collection, action);
		if (read) validatePathPermissions(path, readPermissions, collection, read);
	}

	injectCases(ast, permissions, context.schema);

	return ast;
}
