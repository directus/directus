import { expect, test } from 'vitest';
import { disabledActions } from './app-permissions';

test('lists the admin-only actions by collection', () => {
	expect(disabledActions['directus_extensions']).toEqual(['create', 'delete', 'update']);
});

test('leaves out collections that only require an authenticated user', () => {
	expect(disabledActions['directus_comments']).toBeUndefined();
});
