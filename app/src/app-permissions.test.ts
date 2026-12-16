import { expect, test } from 'vitest';
import { isAdminOnlyAction } from './app-permissions.js';

test.each([
	['directus_collections', 'create'],
	['directus_fields', 'update'],
	['directus_relations', 'delete'],
	['directus_extensions', 'update'],
] as const)('is true for %s %s', (collection, action) => {
	expect(isAdminOnlyAction(collection, action)).toBe(true);
});

test.each([
	['directus_fields', 'read'],
	['directus_comments', 'create'],
	['directus_users', 'update'],
	['articles', 'delete'],
] as const)('is false for %s %s', (collection, action) => {
	expect(isAdminOnlyAction(collection, action)).toBe(false);
});
