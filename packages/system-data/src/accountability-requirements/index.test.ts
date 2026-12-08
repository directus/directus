import { describe, expect, it } from 'vitest';
import { isSystemCollection } from '../collections/index.js';
import type { PermissionsAction } from '../types.js';
import requirements from './accountability-requirements.yaml';
import { getAccountabilityRequirement } from './index.js';

const ACTIONS: PermissionsAction[] = ['create', 'read', 'update', 'delete'];

const entries = Object.entries(requirements as Record<string, Record<string, string>>);

describe('accountability-requirements.yaml', () => {
	it('only lists system collections', () => {
		for (const [collection] of entries) {
			expect(isSystemCollection(collection)).toBe(true);
		}
	});

	it('only uses known actions and requirements', () => {
		for (const [, actions] of entries) {
			for (const [action, requirement] of Object.entries(actions)) {
				expect(ACTIONS).toContain(action);
				expect(['admin', 'user']).toContain(requirement);
			}
		}
	});
});

describe('getAccountabilityRequirement', () => {
	it('returns the listed requirement, or null, for every collection and action', () => {
		for (const [collection, actions] of entries) {
			for (const action of ACTIONS) {
				expect(getAccountabilityRequirement(collection, action)).toBe(actions[action] ?? null);
			}
		}
	});

	it('returns null for a collection without requirements', () => {
		expect(getAccountabilityRequirement('not_listed', 'create')).toBeNull();
	});
});
