import { useEnv } from '@directus/env';
import type { ReadStep } from '../../plan-read/plan-read.js';
import type { ReadParams } from '../../render-read/render-statement.js';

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
