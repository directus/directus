import type { Accountability, Permission, PermissionsAction } from '@directus/types';
import type { AST } from '../../../types/ast.js';
import { isAdmin } from '../../../utils/is-admin.js';
import { fetchPermissions } from '../../lib/fetch-permissions.js';
import { fetchPolicies } from '../../lib/fetch-policies.js';
import type { Context } from '../../types.js';
import { assertCollectionActive } from '../assert-collection-active/assert-collection-active.js';
import { collectionsInFieldMap, getFieldsByPath, type VersionedLevel } from './lib/fields-by-path.js';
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
 * nodes can be read with access to only the live collection's fields or only the shadow table's, see `VersionedLevel`.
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

	for (const [path, { collection, action, read, shadow, versioned }] of fieldMap) {
		if (shadow) continue;

		const fields = [
			...(action ?? []),
			...(read ?? []),
			...(versioned?.selected ?? []),
			...(versioned?.query.action ?? []),
			...(versioned?.query.read ?? []),
		];

		validatePathExistence(path, collection, new Set(fields), context.schema);
	}

	if (isAdmin(accountability)) return ast;

	const policies = await fetchPolicies(accountability, context);

	const fetchFor = (action: PermissionsAction) =>
		fetchPermissions({ action, policies, collections, accountability }, context);

	const permissions = await fetchFor(action);
	const readPermissions = action === 'read' ? permissions : await fetchFor('read');

	for (const [key, { collection, action, read, shadow, versioned }] of fieldMap) {
		// Errors of shadow tables name the level that reads them, whose path is the key without the shadow table
		const path = shadow ? key.split('.').slice(0, -1).join('.') : key;

		if (action) validatePathPermissions(path, permissions, collection, action);
		if (read) validatePathPermissions(path, readPermissions, collection, read);

		if (versioned) validateVersionedLevel(path, collection, versioned, permissions, readPermissions);
	}

	injectCases(ast, permissions, context.schema);

	return ast;
}

/**
 * Validate the fields of a versioned level against the live collection, see `VersionedLevel`. The live items aren't read
 * without access to them, as their cases exclude them then.
 */
function validateVersionedLevel(
	path: string,
	collection: string,
	{ shadow, selected, query }: VersionedLevel,
	permissions: Permission[],
	readPermissions: Permission[],
) {
	// The shadow table's permissions grant the fields of the versions, which are fields of the collection
	const levelPermissions = permissions.map((permission) =>
		permission.collection === shadow ? { ...permission, collection } : permission,
	);

	validatePathPermissions(path, levelPermissions, collection, selected);

	const hasLiveAccess = (permissions: Permission[]) =>
		permissions.some((permission) => permission.collection === collection);

	if (query.action && hasLiveAccess(permissions)) validatePathPermissions(path, permissions, collection, query.action);
	if (query.read && hasLiveAccess(readPermissions))
		validatePathPermissions(path, readPermissions, collection, query.read);
}
