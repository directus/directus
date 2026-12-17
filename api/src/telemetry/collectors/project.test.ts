import type { SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { SettingsService } from '../../services/settings.js';
import { collectProject } from './project.js';

vi.mock('@directus/env', () => ({
	useEnv: vi.fn().mockReturnValue({ PUBLIC_URL: 'https://example.com' }),
}));

vi.mock('directus/version', () => ({
	version: '11.0.0',
}));

vi.mock('../../services/settings.js', () => ({
	SettingsService: vi.fn().mockImplementation(function () {
		return {
			readSingleton: vi.fn().mockResolvedValue({ project_id: '018cc701-e800-7000-8000-000000000000' }),
		};
	}),
}));

vi.mock('../utils/derive-created-at-from-uuid.js', () => ({
	deriveCreatedAtFromUuid: vi.fn().mockReturnValue('2024-01-01T00:00:00.000Z'),
}));

vi.mock('../utils/get-templates-applied.js', () => ({
	getTemplatesApplied: vi.fn().mockReturnValue([]),
}));

afterEach(() => {
	vi.clearAllMocks();
});

describe('collectProject', () => {
	const mockDb = {} as Knex;
	const mockSchema = {} as SchemaOverview;

	test('returns project info with id, version, and created_at', async () => {
		const result = await collectProject(mockDb, mockSchema);
		expect(result.id).toBe('018cc701-e800-7000-8000-000000000000');
		expect(result.version).toBe('11.0.0');
		expect(result.created_at).toBe('2024-01-01T00:00:00.000Z');
		expect(result.url).toBe('https://example.com');
	});

	test('returns empty templates_applied', async () => {
		const result = await collectProject(mockDb, mockSchema);
		expect(result.templates_applied).toEqual([]);
	});

	test('reads the project id without emitting events', async () => {
		const readSingleton = vi.fn().mockResolvedValue({ project_id: '018cc701-e800-7000-8000-000000000000' });

		vi.mocked(SettingsService).mockImplementationOnce(function () {
			return { readSingleton } as any;
		});

		await collectProject(mockDb, mockSchema);

		expect(readSingleton).toHaveBeenCalledWith({ fields: ['project_id'] }, { emitEvents: false });
	});
});
