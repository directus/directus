import type { Accountability, PermissionsAction } from '@directus/types';
import { uniq } from 'lodash-es';
import type { AST } from '../../../types/ast.js';
import { isAdmin } from '../../../utils/is-admin.js';
import { fetchPermissions } from '../../lib/fetch-permissions.js';
import { fetchPolicies } from '../../lib/fetch-policies.js';
import type { Context } from '../../types.js';
import { assertCollectionActive } from '../assert-collection-active/assert-collection-active.js';
import { getFieldAccess } from './lib/fields-by-path.js';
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
 * (including read access to the shadow tables of versioned nodes and the fields their filters read from them). Versioned
 * nodes can be read with access to only the live collection's fields or only the shadow table's, see `getFieldAccess`.
 * For non-admins, also injects the permission rules as `cases` into the AST, which `runAst` uses to
 * restrict rows and null out fields the user may not see. Mutates and returns the given AST.
 */
export async function validateAst(options: ValidateAstOptions, context: Context) {
	const { ast, action, accountability } = options;
	const { paths, requirements } = getFieldAccess(ast, context);

	// Every collection the query traverses into has to be active, not just the one it is addressed at
	for (const { collection } of paths.values()) {
		await assertCollectionActive({ accountability, action, collection }, context);
	}

	for (const [path, { collection, fields }] of paths) {
		validatePathExistence(context.schema, collection, fields, path);
	}

	if (isAdmin(accountability)) return ast;

	const policies = await fetchPolicies(accountability, context);
	const collections = uniq(requirements.flatMap(({ grantedBy }) => grantedBy));

	const fetchFor = (action: PermissionsAction) =>
		fetchPermissions({ action, policies, collections, accountability }, context);

	const permissions = await fetchFor(action);

	if (action === 'read') {
		for (const requirement of requirements) {
			const { path, collection, fields, grantedBy, optional } = requirement;

			if (optional && !permissions.some((permission) => grantedBy.includes(permission.collection))) continue;

			validatePathPermissions(path, permissions, collection, fields, grantedBy);
		}
	} else {
		const readPermissions = await fetchFor('read');

		for (const requirement of requirements) {
			const { path, collection, fields, grantedBy, checkedAs, optional } = requirement;
			const checkPermissions = checkedAs === 'action' ? permissions : readPermissions;

			if (optional && !checkPermissions.some((permission) => grantedBy.includes(permission.collection))) continue;

			validatePathPermissions(path, checkPermissions, collection, fields, grantedBy);
		}
	}

	injectCases(ast, permissions, context.schema);

	return ast;
}
