import hash from 'object-hash';
import type { Rule } from '../types.js';

/**
 * Deduplicate the rules by merging the field sets of the rules with identical filters
 *
 * This allows the cases injection to be more efficient by not having to generate duplicate
 * case/when clauses for rules where the filter is identical
 */
export function dedupeAccess(rules: Rule[]): Pick<Rule, 'permissions' | 'fields'>[] {
	// Map of `filterHash: rule`
	const map: Map<string, { permissions: Rule['permissions']; fields: Set<string> }> = new Map();

	for (const { permissions, fields } of rules) {
		// Two JS objects can't be equality checked. Object-hash will resort any nested arrays
		// deterministically meaning that this can be used to compare two rule sets where the array
		// order does not matter
		const filterHash = hash(permissions ?? {}, {
			algorithm: 'passthrough',
			unorderedArrays: true,
		});

		if (map.has(filterHash) === false) {
			map.set(filterHash, { permissions, fields: new Set() });
		}

		const info = map.get(filterHash)!;

		for (const field of fields) {
			info.fields.add(field);
		}
	}

	return Array.from(map.values());
}
