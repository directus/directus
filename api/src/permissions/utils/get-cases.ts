import type { Filter } from '@directus/types';
import type { FieldKey, Rule } from '../types.js';
import { dedupeAccess } from './dedupe-access.js';

/**
 * Cases of the rules, and the indexes of the cases that grant each field
 */
export function getCases(rules: Rule[], requestedKeys: string[]) {
	const cases: Filter[] = [];
	const caseMap: Record<FieldKey, number[]> = {};

	// TODO this can be optimized if there is only one rule to skip the whole case/where system,
	//  since fields that are not allowed at all are already filtered out

	// TODO this can be optimized if all cases are the same for all requested keys, as those should be
	//

	let index = 0;

	for (const { permissions, fields } of dedupeAccess(rules)) {
		// If none of the fields in the current rule overlap with the actually requested
		// fields in the AST, we can ignore this case altogether
		if (
			requestedKeys.length > 0 &&
			fields.has('*') === false &&
			Array.from(fields).every((field) => requestedKeys.includes(field) === false)
		) {
			continue;
		}

		cases.push(permissions ?? {});

		for (const field of fields) {
			caseMap[field] = [...(caseMap[field] ?? []), index];
		}

		index++;
	}

	return {
		cases,
		caseMap,
	};
}
