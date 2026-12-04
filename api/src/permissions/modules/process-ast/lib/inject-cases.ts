import type { Permission } from '@directus/types';
import { uniq } from 'lodash-es';
import type { AST } from '../../../../types/ast.js';
import { type AstLevel, getAstLevels } from '../../../../utils/get-ast-levels.js';
import { getUnaliasedFieldKey } from '../../../utils/get-unaliased-field-key.js';
import { getCases } from './get-cases.js';

type Access = ReturnType<typeof getCases>;

/**
 * Mutates passed AST
 *
 * @param ast - Read query AST
 * @param permissions - Expected to be filtered down for the policies and action already
 */
export function injectCases(ast: AST, permissions: Permission[]) {
	for (const level of getAstLevels(ast)) {
		level.cases = getLevelCases(level, permissions);
	}
}

/**
 * Cases of the level, with the cases that apply to each of its children set on them
 */
function getLevelCases({ collection, children }: AstLevel, permissions: Permission[]) {
	// Use uniq here, since there might be multiple duplications due to aliases or functions
	const requestedKeys = uniq(children.map(getUnaliasedFieldKey));
	const access = getCases(collection, permissions, requestedKeys);

	for (const child of children) {
		const fieldKey = getUnaliasedFieldKey(child);

		// Validation should catch any fields that are attempted to be read that don't have any access control configured.
		// When there are no access rules for this field, and no rules for "all" fields `*`, we missed something in the validation
		// and should abort.
		if (!access.caseMap['*'] && !access.caseMap[fieldKey]) {
			throw new Error(`Cannot extract access permissions for field "${fieldKey}" in collection "${collection}"`);
		}

		child.whenCase = getFieldCases(access, fieldKey);

		if (child.type === 'functionField') {
			child.cases = getCases(child.relatedCollection, permissions, []).cases;
		}
	}

	return access.cases;
}

/**
 * Indexes of the cases that allow reading the field, empty if every row that can be read may read it,
 * which skips the case/when overhead in the query
 */
function getFieldCases({ caseMap, allowedFields }: Access, fieldKey: string): number[] {
	if (allowedFields.has('*') || allowedFields.has(fieldKey)) return [];

	return [...(caseMap['*'] ?? []), ...(caseMap[fieldKey] ?? [])];
}
