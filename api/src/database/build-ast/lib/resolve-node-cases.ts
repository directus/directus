import { uniq } from 'lodash-es';
import { createFieldsForbiddenError } from '../../../permissions/utils/create-error.js';
import type { BuildContext } from '../build-ast.js';
import {
	assertCaseResolves,
	assertCasesResolve,
	getGuardedByAll,
	resolveCases,
	type ResolvedCase,
} from './resolve-cases.js';

/**
 * A requested or aggregated field, with the column or relation that takes its `guardedBy`, or `null` when none was
 * added
 */
export interface GuardedField {
	name: string;
	/** Other fields it's read with (e.g. an a2o's collection field) */
	reads: string[];
	target: { guardedBy: number[] } | null;
}

/**
 * Resolves the node's cases and sets `guardedBy` on each requested field's column or relation. Throws if a rule the SQL
 * needs doesn't resolve.
 */
export function resolveNodeCases(
	ctx: BuildContext,
	collection: string,
	fields: GuardedField[],
	nodePath: string,
): ResolvedCase[] {
	// Aliases and functions can name the same field more than once
	const access = resolveCases(ctx, collection, uniq(fields.map(({ name }) => name)));

	assertCasesResolve(collection, access.cases);

	for (const { name, reads, target } of fields) {
		const guardedBy = getGuardedByAll(access, [name, ...reads]);

		if (!guardedBy) throw createFieldsForbiddenError(nodePath, collection, reads);

		for (const index of guardedBy) {
			assertCaseResolves(collection, access.cases[index]!);
		}

		if (target) target.guardedBy = guardedBy;
	}

	return access.cases;
}
