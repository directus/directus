import type { Filter, Permission, SchemaOverview } from '@directus/types';
import { range, uniq } from 'lodash-es';
import { VERSION_SYSTEM_FIELDS } from '../../../../services/version-tables/constants.js';
import type { AST } from '../../../../types/ast.js';
import { getCases } from '../../../utils/get-cases.js';
import { getUnaliasedFieldKey } from '../../../utils/get-unaliased-field-key.js';
import { type CollectionNode, walkAst } from '../utils/walk-ast.js';

type Access = ReturnType<typeof getCases>;

/**
 * Mutates passed AST
 *
 * @param ast - Read query AST
 * @param permissions - Expected to be filtered down for the policies and action already
 */
export function injectCases(ast: AST, permissions: Permission[], schema: SchemaOverview) {
	for (const level of walkAst(ast)) {
		level.cases = getLevelCases(level, permissions, schema);
	}
}

/**
 * Cases of the level, with the cases that apply to each of its children set on them. The permissions of the shadow
 * table of a versioned level apply to its version rows instead of the ones of the collection.
 */
function getLevelCases(
	{ collection, children: allChildren, versioned }: CollectionNode,
	permissions: Permission[],
	schema: SchemaOverview,
) {
	// Version system fields aren't fields of the collection, permissions don't apply to them
	const children = allChildren.filter((child) => child.type !== 'version');
	// Use uniq here, since there might be multiple duplications due to aliases or functions
	const requestedKeys = uniq(children.map(getUnaliasedFieldKey));
	const live = getCases(collection, permissions, requestedKeys);
	const shadow = versioned ? schema.versioning?.[collection]?.shadow?.collection : null;
	const versions = shadow ? getCases(shadow, permissions, requestedKeys) : null;

	const cases = versions
		? [...live.cases.map((rule) => withType(rule, '_eq')), ...versions.cases.map((rule) => withType(rule, '_neq'))]
		: live.cases;

	for (const child of children) {
		const fieldKey = getUnaliasedFieldKey(child);

		// Validation should catch any fields that are attempted to be read that don't have any access control configured.
		// When there are no access rules for this field, and no rules for "all" fields `*`, we missed something in the validation
		// and should abort.
		// Versioned levels may only have access to it on the versions, see `getFieldAccess`
		const hasCases = (access: Access) => Boolean(access.caseMap['*'] || access.caseMap[fieldKey]);

		if (!hasCases(live) && !(versions && hasCases(versions))) {
			throw new Error(`Cannot extract access permissions for field "${fieldKey}" in collection "${collection}"`);
		}

		child.whenCase = versions ? getVersionedFieldCases(live, versions, fieldKey) : getFieldCases(live, fieldKey);

		if (child.type === 'functionField') {
			child.cases = getCases(child.relatedCollection, permissions, []).cases;
		}
	}

	return cases;
}

function hasFullAccess({ allowedFields }: Access, fieldKey: string): boolean {
	return allowedFields.has('*') || allowedFields.has(fieldKey);
}

/**
 * Indexes of the cases that allow reading the field, empty if every row that can be read may read it,
 * which skips the case/when overhead in the query
 */
function getFieldCases(access: Access, fieldKey: string): number[] {
	if (hasFullAccess(access, fieldKey)) return [];

	return [...(access.caseMap['*'] ?? []), ...(access.caseMap[fieldKey] ?? [])];
}

/**
 * `getFieldCases` for the combined live and version cases of a versioned level. Version rows without access to the
 * field return it as null
 */
function getVersionedFieldCases(live: Access, versions: Access, fieldKey: string): number[] {
	const liveFull = hasFullAccess(live, fieldKey);
	const versionsFull = hasFullAccess(versions, fieldKey);

	if (liveFull && versionsFull) return [];

	return [
		...(liveFull ? range(live.cases.length) : getFieldCases(live, fieldKey)),
		...(versionsFull ? range(versions.cases.length) : getFieldCases(versions, fieldKey)).map(
			(index) => index + live.cases.length,
		),
	];
}

/**
 * Limit a rule to the live rows (`_eq`) or the version rows (`_neq`) of a versioned read, as live items are read as
 * their published version
 */
function withType(rule: Filter, operator: '_eq' | '_neq'): Filter {
	return { _and: [rule, { [VERSION_SYSTEM_FIELDS.type]: { [operator]: 'published' } }] } as Filter;
}
