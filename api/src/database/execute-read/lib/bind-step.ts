import { useEnv } from '@directus/env';
import { merge } from 'lodash-es';
import type { ReadWhere, ReadWhereEntry } from '../../plan-read/lib/plan-where.js';
import type { ReadStep } from '../../plan-read/plan-read.js';
import type { ReadParams } from '../../render-read/render-statement.js';

/**
 * The key list of a nested step: the parent keys merged by position into the user's `_in` on the link column. Runs once
 * for the whole list, before any chunking.
 */
export function mergeUserKeys(step: ReadStep, parentKeys: unknown[]): unknown[] {
	const userValues = findKeys(step.statement.where)?.merge;
	return userValues ? merge(structuredClone(userValues), parentKeys) : parentKeys;
}

/**
 * The params for a nested step's statement and key list, with the pagination its relation type overrides. `batch` picks
 * the o2m window; other types ignore it.
 */
export function bindStep(step: ReadStep, keys: unknown[], batch: number): ReadParams {
	const child = step.child!;
	const { offset, page } = step.node.query;

	switch (child.type) {
		case 'm2o':
			return { keys: [keys], pagination: { limit: -1, offset, page } };

		case 'o2m': {
			const size = Number(useEnv()['RELATIONAL_BATCH_SIZE']);
			return { keys: [keys], pagination: { limit: size, offset: batch * size, page: null } };
		}

		case 'a2o':
			return { keys: [keys], pagination: { limit: keys.length, offset, page } };
	}
}

/** Finds the parent keys entry, which cases may have wrapped in an `and` group */
function findKeys(where: ReadWhere): Extract<ReadWhereEntry, { kind: 'keys' }> | null {
	for (const entry of where) {
		if (entry.kind === 'keys') return entry;

		if (entry.kind === 'and' || entry.kind === 'or') {
			for (const child of entry.children) {
				const found = findKeys(child);
				if (found) return found;
			}
		}
	}

	return null;
}
