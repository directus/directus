import type { Filter } from '@directus/types';
import type { FieldKey, Rule } from '../types.js';
import { dedupeAccess } from './dedupe-access.js';

/**
 * Cases of the rules of one collection, the indexes of the cases that grant each field, and the fields granted on
 * every row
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

	// Field that are allowed no matter what conditions exist for the item. These come from
	// rules where the item read access is "everything"
	const allowedFields = new Set(
		rules.filter(({ permissions }) => Object.keys(permissions ?? {}).length === 0).flatMap(({ fields }) => [...fields]),
	);

	return {
		cases,
		caseMap,
		allowedFields,
	};
}
