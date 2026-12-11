import type { Accountability, Permission, PermissionsAction } from '@directus/types';
import { uniq } from 'lodash-es';
import type { AST } from '../../../types/ast.js';
import { isAdmin } from '../../../utils/is-admin.js';
import { isShadowCollection } from '../../../versioning/schema.js';
import { fetchPermissions } from '../../lib/fetch-permissions.js';
import { fetchPolicies } from '../../lib/fetch-policies.js';
import type { Context } from '../../types.js';
import { assertCollectionActive } from '../assert-collection-active/assert-collection-active.js';
import { getFieldAccess } from './lib/fields-by-path.js';
import { injectCases } from './lib/inject-cases.js';
import { pruneAst } from './lib/prune-ast.js';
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
 * First drops what the user can't read but didn't request by name, see `pruneAst`. Then throws if a requested field doesn't exist, a traversed collection is inactive, or access is missing
 * (including read access to the shadow tables of versioned nodes and the fields their filters read from them). Versioned
 * nodes can be read with access to only the live collection's fields or only the shadow table's, see `getFieldAccess`.
 * For non-admins, also injects the permission rules as `cases` into the AST, which `runAst` uses to
 * restrict rows and null out fields the user may not see. Mutates and returns the given AST.
 */
export async function validateAst(options: ValidateAstOptions, context: Context) {
	const { ast, action, accountability } = options;

	let permissions: Permission[] | null = null;
	let readPermissions: Permission[] | null = null;

	if (!isAdmin(accountability)) {
		// Pruning only removes from the AST, so its collections cover the ones of the pruned AST
		const collections = uniq(getFieldAccess(ast, context).flatMap(({ grantedBy }) => grantedBy));
		const policies = await fetchPolicies(accountability, context);

		const fetchFor = (action: PermissionsAction) =>
			fetchPermissions({ action, policies, collections, accountability }, context);

		permissions = await fetchFor(action);
		readPermissions = action === 'read' ? permissions : await fetchFor('read');
	}

	pruneAst(ast, readPermissions, context);

	const requirements = getFieldAccess(ast, context);

	// Every collection the query traverses into has to be active, not just the one it is addressed at
	for (const collection of uniq(requirements.map(({ collection }) => collection))) {
		if (isShadowCollection(context.schema, collection)) continue;
		await assertCollectionActive({ accountability, action, collection }, context);
	}

	for (const { path, collection, fields } of requirements) {
		validatePathExistence(context.schema, collection, fields, path);
	}

	if (!permissions || !readPermissions) return ast;

	for (const requirement of requirements) {
		const { path, collection, fields, grantedBy, checkedAs, optional } = requirement;
		const checkPermissions = checkedAs === 'action' ? permissions : readPermissions;

		if (optional && !checkPermissions.some((permission) => grantedBy.includes(permission.collection))) continue;

		validatePathPermissions(path, checkPermissions, collection, fields, grantedBy);
	}

	injectCases(ast, permissions, context.schema);

	return ast;
}
