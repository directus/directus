import type { Permission } from '@directus/types';
import { isCollectionActive } from '@directus/utils';
import type { A2MNode, AST, ChildNode } from '../../../../types/ast.js';
import type { Context } from '../../../types.js';
import { getUnaliasedFieldKey } from '../../../utils/get-unaliased-field-key.js';
import { getAllowedFields } from '../../fetch-allowed-fields/fetch-allowed-fields.js';
import { walkAst } from '../utils/walk-ast.js';
import { getVersionedLevelRules } from './versioned-access.js';

/**
 * Drops what `getAstFromQuery` added to the AST that can't be read, instead of rejecting the request for it:
 *
 * - relations to collections without read access, whether requested by name or through a wildcard
 * - related collections of a2o relations without read access
 * - fields that only come from wildcards and can't be read, see `FieldNode['implicit']`
 * - all fields of collections none of whose fields can be read
 *
 * Replaces default sorts on fields that can't be read, see `AST['defaultSort']`, and drops regular fields that are
 * included as a nested relation as well. Versioned levels can be read with access to the live collection or its shadow
 * table, see `getVersionedLevelRules`. Mutates the given AST.
 *
 * @param permissions - Read permissions of the user, `null` for the system and admins, who can read everything
 */
export function pruneAst(ast: AST, permissions: Permission[] | null, context: Context): void {
	for (const level of walkAst(ast)) {
		if (permissions) {
			const access = createAccess(permissions, level.versioned, context);
			const allowedFields = access.allowedFields(level.collection);
			const canRead = (field: string) => allowedFields.includes('*') || allowedFields.includes(field);

			level.children =
				allowedFields.length === 0
					? []
					: level.children.filter((child) => {
							if (child.type === 'version') return true;
							if (child.implicit && !canRead(getUnaliasedFieldKey(child))) return false;
							if (child.type === 'm2o') return access.has(child.relation.related_collection!);
							if (child.type === 'o2m') return access.has(child.relation.collection);
							return true;
						});

			for (const child of level.children) {
				if (child.type === 'a2o') pruneA2OCollections(child, access, context);
			}

			const { node } = level;
			const sortField = level.query.sort?.[0];

			if ((node.type === 'root' || node.type === 'o2m') && node.defaultSort && sortField && !canRead(sortField)) {
				level.query.sort = allowedFields.length > 0 ? [allowedFields[0]!] : null;
			}
		}

		level.children = dedupeChildren(level.children);
	}
}

type Access = ReturnType<typeof createAccess>;

/**
 * Read access to the collections of a level, of the live collection or its shadow table on versioned levels
 */
function createAccess(permissions: Permission[], versioned: boolean, context: Context) {
	const grantingPermissions = (collection: string) => {
		const grantedBy = getVersionedLevelRules(collection, versioned, context)?.selected.grantedBy ?? [collection];
		return permissions.filter((permission) => grantedBy.includes(permission.collection));
	};

	return {
		has: (collection: string) => grantingPermissions(collection).length > 0,
		allowedFields: (collection: string) =>
			getAllowedFields(grantingPermissions(collection), collection, context.schema),
	};
}

function pruneA2OCollections(node: A2MNode, access: Access, context: Context) {
	// Inactive collections are only included when requested by name, `validateAst` rejects them
	const names = node.names.filter(
		(collection) => !isCollectionActive(context.schema.collections[collection]) || access.has(collection),
	);

	for (const collection of node.names) {
		if (names.includes(collection)) continue;

		delete node.children[collection];
		delete node.query[collection];
		delete node.relatedKey[collection];
	}

	node.names = names;
}

/**
 * Drops the regular fields that are included as a nested relation as well, f.e. `author` of `*,author.name`
 */
function dedupeChildren(children: ChildNode[]): ChildNode[] {
	// Version nodes are keyed by their system key, which may equal a regular field's key
	const nestedKeys = new Set(
		children.filter((child) => child.type !== 'field' && child.type !== 'version').map((child) => child.fieldKey),
	);

	return children.filter((child) => child.type !== 'field' || !nestedKeys.has(child.fieldKey));
}
