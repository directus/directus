import { CollectionInactiveError } from '@directus/errors';
import type { PermissionsAction, SchemaOverview } from '@directus/types';
import { isCollectionActive } from '@directus/utils';
import type { AST, ValidatedAST } from '../../../types/ast.js';
import { withShadowCollection } from '../../../versioning/schema.js';
import type { Access } from '../../types.js';
import { createCollectionForbiddenError } from '../../utils/create-error.js';
import { getAccessRequirements } from './lib/access-requirements.js';
import { injectCases } from './lib/inject-cases.js';
import { validatePathExistence } from './utils/validate-path/validate-path-existence.js';
import { validatePathPermissions } from './utils/validate-path/validate-path-permissions.js';

export interface ValidateAstOptions<A extends PermissionsAction = PermissionsAction> {
	/**
	 * Action of the request, required for the fields it returns: the selected fields and the fields of `aggregate` and
	 * `group`. Fields only used to find the items, in `filter` and `sort`, require `read`
	 */
	action: A;
}

export interface ValidateAstContext<A extends PermissionsAction = PermissionsAction> {
	schema: SchemaOverview;
	access: Access<A> | null;
}

/**
 * Validates an AST against the schema and access rules, the second step of reading data between buildAst and runAst.
 *
 * Every collection and field referenced by the AST must exist, belong to an active collection, and be granted by the
 * applicable access rules. These rules are then injected into the AST as cases to restrict rows and nullify fields
 * that the user cannot access.
 *
 * @throws {ForbiddenError} For collections and fields that don't exist or aren't granted, alike so they can't be told
 * apart, and for inactive collections without any rules
 * @throws {CollectionInactiveError} For inactive collections otherwise
 * @returns The AST, with the cases injected in place
 */
export function validateAst<A extends PermissionsAction>(
	ast: AST,
	options: ValidateAstOptions<A>,
	context: ValidateAstContext<A>,
): ValidatedAST {
	const { action } = options;
	const { schema, access } = context;

	const requirements = getAccessRequirements(ast, { action }, { schema });

	for (const { path, collection, fields } of requirements) {
		validatePathExistence(schema, collection, fields, path);

		if (isCollectionActive(schema.collections[collection]!)) continue;

		// Treat inactive collections as nonexistent when access is denied
		if (access && !access[action].get(collection)?.length) {
			throw createCollectionForbiddenError(path, collection);
		}

		throw new CollectionInactiveError({ collection });
	}

	if (access === null) return ast as ValidatedAST;

	for (const { path, collection, action, fields, versioned } of requirements) {
		// Either the live collection or its shadow collection may grant access for versioned queries
		const grantors = versioned ? withShadowCollection(schema, collection) : [collection];
		const rules = grantors.flatMap((grantor) => access[action].get(grantor) ?? []);

		validatePathPermissions(path, collection, fields, rules);
	}

	injectCases(ast, access[action], schema);

	return ast as ValidatedAST;
}
