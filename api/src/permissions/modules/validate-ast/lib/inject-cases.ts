import type { SchemaOverview } from '@directus/types';
import { mergeFilters } from '@directus/utils';
import { isEmpty, uniq } from 'lodash-es';
import { VERSION_SYSTEM_FIELDS } from '../../../../services/version-tables/constants.js';
import type { AST } from '../../../../types/ast.js';
import type { ActionRules, Rule } from '../../../types.js';
import { getCases } from '../../../utils/get-cases.js';
import { getUnaliasedFieldKey } from '../../../utils/get-unaliased-field-key.js';
import { type CollectionNode, walkAst } from '../utils/walk-ast.js';

/**
 * Injects permission cases into every collection level of the AST, mutating it in place.
 *
 * Each level receives a `cases` property containing the permission cases that determine which rows can be read.
 * Each child field receives a `whenCase` property containing the indexes of the cases under which that field
 * can be read. This allows fields to resolve to `null` when the row is readable but the field itself is not.
 *
 * @param ast - Read query AST
 * @param rules - Action permission rules
 * @param schema - Schema overview
 */
export function injectCases(ast: AST, rules: ActionRules, schema: SchemaOverview) {
	for (const level of walkAst(ast)) {
		level.cases = getLevelCases(level, rules, schema);
	}
}

/**
 * Generates permission cases for a collection level and assigns field-level permission cases to its children.
 *
 * @param level - Collection level of the AST being processed
 * @param rules - Action permission rules
 * @param schema - Schema overview
 *
 * @returns The permission cases for the given collection
 * @throws {Error} When no case grants a requested field
 *
 */
function getLevelCases(
	{ collection, children: allChildren, versioned }: CollectionNode,
	rules: ActionRules,
	schema: SchemaOverview,
) {
	// Version system fields aren't fields of the collection, permissions don't apply to them
	const children = allChildren.filter((child) => child.type !== 'version');
	// Use uniq here, since there might be multiple duplications due to aliases or functions
	const requestedKeys = uniq(children.map(getUnaliasedFieldKey));
	const live = rules.get(collection) ?? [];
	const shadow = versioned ? schema.versioning?.[collection]?.shadow?.collection : null;
	const versions = shadow ? (rules.get(shadow) ?? []) : null;

	const { cases, caseMap } = getCases(
		versions
			? [
					...live.map((rule) => ({
						...rule,
						permissions: mergeFilters(rule.permissions, { [VERSION_SYSTEM_FIELDS.type]: { _eq: 'published' } }),
					})),
					...versions.map((rule) => ({
						...rule,
						permissions: mergeFilters(rule.permissions, { [VERSION_SYSTEM_FIELDS.type]: { _neq: 'published' } }),
					})),
				]
			: live,
		requestedKeys,
	);

	for (const child of children) {
		const fieldKey = getUnaliasedFieldKey(child);
		const fieldCases = [...(caseMap['*'] ?? []), ...(caseMap[fieldKey] ?? [])];

		// Validation should catch any fields that are attempted to be read that don't have any access control configured.
		// When there are no access rules for this field, and no rules for "all" fields `*`, we missed something in the validation
		// and should abort.
		if (fieldCases.length === 0) {
			throw new Error(`Cannot extract access permissions for field "${fieldKey}" in collection "${collection}"`);
		}

		// The case/when is only needed if not every row that can be read may read the field
		const fullAccess = hasFullAccess(live, fieldKey) && (versions === null || hasFullAccess(versions, fieldKey));

		child.whenCase = fullAccess ? [] : fieldCases;

		if (child.type === 'functionField') {
			child.cases = getCases(rules.get(child.relatedCollection) ?? [], []).cases;
		}
	}

	return cases;
}

/**
 * Whether a rule without a filter grants the field
 */
function hasFullAccess(rules: Rule[], fieldKey: string): boolean {
	return rules.some(({ permissions, fields }) => isEmpty(permissions) && (fields.has('*') || fields.has(fieldKey)));
}
