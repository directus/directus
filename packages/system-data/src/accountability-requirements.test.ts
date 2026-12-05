import { describe, expect, it } from 'vitest';
import { ACCOUNTABILITY_REQUIREMENTS } from './accountability-requirements.js';
import { isSystemCollection } from './collections/index.js';
import type { PermissionsAction } from './types.js';

describe('ACCOUNTABILITY_REQUIREMENTS', () => {
	it('has no duplicate collection+action entries', () => {
		const keys = ACCOUNTABILITY_REQUIREMENTS.map((requirement) => `${requirement.collection}:${requirement.action}`);
		expect(new Set(keys).size).toBe(keys.length);
	});

	it('every row targets a system collection', () => {
		for (const { collection } of ACCOUNTABILITY_REQUIREMENTS) {
			expect(isSystemCollection(collection)).toBe(true);
		}
	});

	it('every row has a valid action and requirement', () => {
		// The typed binding is the check - the const itself can't carry a `satisfies` clause under
		// isolatedDeclarations (TS9010). A stray `action` or `requires` fails typecheck here.
		const rows: readonly { collection: string; action: PermissionsAction; requires: 'admin' | 'user' }[] =
			ACCOUNTABILITY_REQUIREMENTS;

		expect(rows).toBe(ACCOUNTABILITY_REQUIREMENTS);
	});
});
