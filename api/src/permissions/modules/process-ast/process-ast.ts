import type { Accountability, PermissionsAction } from '@directus/types';
import type { AST } from '../../../types/ast.js';
import { rewriteVersionedQuery } from '../../../versioning/query.js';
import { fetchPermissions } from '../../lib/fetch-permissions.js';
import { fetchPolicies } from '../../lib/fetch-policies.js';
import type { Context } from '../../types.js';
import { assertCollectionActive } from '../assert-collection-active/assert-collection-active.js';
import { collectionsInFieldMap, getFieldsByPath } from './lib/field-map.js';
import { injectCases } from './lib/inject-cases.js';
import { walkAst } from './utils/get-ast-levels.js';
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
	const fieldMap = getFieldsByPath(options.ast, context.schema);
	const collections = collectionsInFieldMap(fieldMap);

	// Every collection the query traverses into has to be active, not just the one it is addressed at.
	for (const collection of collections) {
		await assertCollectionActive(
			{ accountability: options.accountability, action: options.action, collection },
			context,
		);
	}

	if (!options.accountability || options.accountability.admin) {
		// Validate the field existence, even if no permissions apply to the current accountability
		for (const [path, { collection, action, read }] of fieldMap) {
			validatePathExistence(path, collection, new Set([...(action ?? []), ...(read ?? [])]), context.schema);
		}

		return options.ast;
	}

	const policies = await fetchPolicies(options.accountability, context);

	const shadows: { path: string; shadow: string; fields: Set<string> }[] = [];

	for (const { path, collection, query, versioning } of walkAst(options.ast)) {
		if (!versioning) continue;

		// The version rows of the level are read from its own shadow table
		const own = context.schema.versioning?.[collection]?.shadow?.collection;

		const levelShadows = {
			...(own ? { [own]: [] } : {}),
			...rewriteVersionedQuery(collection, query, context).shadows,
		};

		for (const [shadow, fields] of Object.entries(levelShadows)) {
			shadows.push({ path: path.join('.'), shadow, fields: new Set(fields) });
			if (!collections.includes(shadow)) collections.push(shadow);
		}
	}

	const permissions = await fetchPermissions(
		{ action: options.action, policies, collections, accountability: options.accountability },
		context,
	);

	const readPermissions =
		options.action === 'read'
			? permissions
			: await fetchPermissions(
					{ action: 'read', policies, collections, accountability: options.accountability },
					context,
				);

	// Validate field existence first
	for (const [path, { collection, action, read }] of fieldMap) {
		validatePathExistence(path, collection, new Set([...(action ?? []), ...(read ?? [])]), context.schema);
	}

	for (const [path, { collection, action, read }] of fieldMap) {
		if (action) validatePathPermissions(path, permissions, collection, action);
		if (read) validatePathPermissions(path, readPermissions, collection, read);
	}

	// Shadow tables aren't part of the field map, as their version rows and the versions filters reach are read
	// through the union collection
	for (const { path, shadow, fields } of shadows) {
		validatePathPermissions(path, readPermissions, shadow, fields);
	}

	injectCases(options.ast, permissions, context.schema);

	return options.ast;
}
