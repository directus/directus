import { getAccountabilityRequirement } from '@directus/system-data';
import { expect, test, vi } from 'vitest';
import { isAdminOnlyAction } from './app-permissions';

vi.mock('@directus/system-data', async (importOriginal) => ({
	...(await importOriginal<typeof import('@directus/system-data')>()),
	getAccountabilityRequirement: vi.fn(),
}));

test.each([
	{ requirement: 'admin', expected: true },
	{ requirement: 'user', expected: false },
	{ requirement: null, expected: false },
] as const)('is $expected for a $requirement requirement', ({ requirement, expected }) => {
	vi.mocked(getAccountabilityRequirement).mockReturnValue(requirement);

	expect(isAdminOnlyAction('any_collection', 'create')).toBe(expected);
	expect(getAccountabilityRequirement).toHaveBeenCalledWith('any_collection', 'create');
});
