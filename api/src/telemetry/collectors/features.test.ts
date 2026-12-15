import type { SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { SettingsService } from '../../services/settings.js';
import { collectFeatures as collect } from './features.js';
import { collectInstalledRegistryExtensions } from './metrics/extensions.js';

vi.mock('@directus/ai', () => ({
	DEFAULT_AI_MODELS: [
		{ provider: 'openai', model: 'gpt-5' },
		{ provider: 'anthropic', model: 'claude-sonnet-4-5' },
		{ provider: 'google', model: 'gemini-2.5-pro' },
	],
}));

vi.mock('@directus/env', () => ({
	useEnv: vi.fn().mockReturnValue({ AI_ENABLED: false }),
}));

vi.mock('../../services/settings.js', () => ({
	SettingsService: vi.fn().mockImplementation(function () {
		return {
			readSingleton: vi.fn().mockResolvedValue({}),
		};
	}),
}));

vi.mock('./metrics/extensions.js', () => ({
	collectInstalledRegistryExtensions: vi.fn().mockResolvedValue([]),
}));

afterEach(() => {
	vi.clearAllMocks();
});

const mockSettings = (settings: Record<string, unknown>) => {
	vi.mocked(SettingsService).mockImplementation(function () {
		return { readSingleton: vi.fn().mockResolvedValue(settings) } as any;
	});
};

describe('collectFeatures', () => {
	const mockDb = {} as Knex;
	const mockSchema = {} as SchemaOverview;
	const readExtensions = vi.fn().mockResolvedValue([]);
	const collectFeatures = (db: Knex, schema: SchemaOverview) => collect(db, schema, readExtensions);

	test('returns all feature sections', async () => {
		const result = await collectFeatures(mockDb, mockSchema);

		expect(result).toHaveProperty('mcp');
		expect(result).toHaveProperty('ai');
		expect(result).toHaveProperty('modules');
		expect(result).toHaveProperty('visual_editor');
		expect(result).toHaveProperty('files');
		expect(result).toHaveProperty('collaborative_editing');
		expect(result).toHaveProperty('mapping');
		expect(result).toHaveProperty('image_editor');
		expect(result).toHaveProperty('extensions');
		expect(result).toHaveProperty('appearance');
	});

	test('defaults mcp fields to false', async () => {
		const result = await collectFeatures(mockDb, mockSchema);

		expect(result.mcp).toEqual({
			enabled: false,
			allow_deletes: false,
			system_prompt: false,
			prompts_collection: false,
			oauth: { enabled: false, dcr: false, cimd: false },
		});
	});

	test('defaults the new settings sections when nothing is configured', async () => {
		const result = await collectFeatures(mockDb, mockSchema);

		expect(result.editing).toStrictEqual({ default_save_action: null });
		expect(result.localization).toStrictEqual({ default_language: null });

		expect(result.public_registration).toStrictEqual({
			enabled: false,
			verify_email: false,
			role: false,
			email_filter: false,
		});

		expect(result.storage).toStrictEqual({ default_folder: false });
		expect(result.product_updates).toStrictEqual({ enabled: false });
		expect(result.ai.translation).toStrictEqual({ glossary: false, style_guide: false, default_model: null });
	});

	test('reads settings via SettingsService without emitting events', async () => {
		const readSingleton = vi.fn().mockResolvedValue({});

		vi.mocked(SettingsService).mockImplementation(function () {
			return { readSingleton } as any;
		});

		await collectFeatures(mockDb, mockSchema);

		expect(readSingleton).toHaveBeenCalledWith(expect.anything(), { emitEvents: false });
	});

	test('lists the installed registry extensions from the shared extensions read', async () => {
		const { useEnv } = await import('@directus/env');
		const env = { AI_ENABLED: false };
		vi.mocked(useEnv).mockReturnValueOnce(env as any);

		vi.mocked(collectInstalledRegistryExtensions).mockResolvedValueOnce([
			{ id: 'ext-1', version: '1.0.0', enabled: true },
		]);

		const result = await collectFeatures(mockDb, mockSchema);

		expect(collectInstalledRegistryExtensions).toHaveBeenCalledWith(readExtensions, env);
		expect(result.extensions.installed.registry).toStrictEqual([{ id: 'ext-1', version: '1.0.0', enabled: true }]);
	});

	test('lists known allowed models and counts the custom ones', async () => {
		mockSettings({
			ai_openai_allowed_models: ['gpt-5', 'my-fine-tune', 'another-custom'],
			ai_anthropic_allowed_models: ['claude-sonnet-4-5'],
			ai_google_allowed_models: 'gemini-2.5-pro',
		});

		const result = await collectFeatures(mockDb, mockSchema);

		expect(result.ai.providers.openai.models).toStrictEqual({ allowed: ['gpt-5'], custom: { count: 2 } });

		expect(result.ai.providers.anthropic.models).toStrictEqual({
			allowed: ['claude-sonnet-4-5'],
			custom: { count: 0 },
		});

		expect(result.ai.providers.google.models).toStrictEqual({ allowed: [], custom: { count: 0 } });
	});

	test('ignores non string allowed models', async () => {
		mockSettings({ ai_openai_allowed_models: ['gpt-5', null, 42] });

		const result = await collectFeatures(mockDb, mockSchema);

		expect(result.ai.providers.openai.models).toStrictEqual({ allowed: ['gpt-5'], custom: { count: 0 } });
	});

	test.each([
		{ websockets: 'true', collab: 'true', setting: true, expected: true },
		{ websockets: 'false', collab: 'true', setting: true, expected: false },
		{ websockets: 'true', collab: 'false', setting: true, expected: false },
		{ websockets: 'true', collab: 'true', setting: false, expected: false },
	])(
		'collaborative editing is $expected with websockets $websockets, collab $collab and setting $setting',
		async ({ websockets, collab, setting, expected }) => {
			const { useEnv } = await import('@directus/env');

			vi.mocked(useEnv).mockReturnValueOnce({
				WEBSOCKETS_ENABLED: websockets,
				WEBSOCKETS_COLLAB_ENABLED: collab,
			} as any);

			mockSettings({ collaborative_editing_enabled: setting });

			const result = await collectFeatures(mockDb, mockSchema);

			expect(result.collaborative_editing.enabled).toBe(expected);
		},
	);

	test('detects enabled modules from module_bar', async () => {
		vi.mocked(SettingsService).mockImplementation(function () {
			return {
				readSingleton: vi.fn().mockResolvedValue({
					module_bar: [
						{ type: 'module', id: 'content', enabled: true },
						{ type: 'module', id: 'visual', enabled: true },
						{ type: 'module', id: 'files', enabled: false },
					],
				}),
			} as any;
		});

		const result = await collectFeatures(mockDb, mockSchema);
		expect(result.modules.content).toBe(true);
		expect(result.modules.visual_editor).toBe(true);
		expect(result.modules.files).toBe(false);
	});

	test('defaults content/files/users/insights/settings to true when module_bar is empty', async () => {
		vi.mocked(SettingsService).mockImplementation(function () {
			return {
				readSingleton: vi.fn().mockResolvedValue({}),
			} as any;
		});

		const result = await collectFeatures(mockDb, mockSchema);
		expect(result.modules.content).toBe(true);
		expect(result.modules.files).toBe(true);
		expect(result.modules.users).toBe(true);
		expect(result.modules.insights).toBe(true);
		expect(result.modules.settings).toBe(true);
		expect(result.modules.visual_editor).toBe(false);
		expect(result.modules.deployments).toBe(false);
	});

	test('returns ai provider structure', async () => {
		const result = await collectFeatures(mockDb, mockSchema);
		expect(result.ai.providers).toHaveProperty('openai');
		expect(result.ai.providers).toHaveProperty('anthropic');
		expect(result.ai.providers).toHaveProperty('google');
		expect(result.ai.providers).toHaveProperty('openai_compatible');
	});

	test('counts openai_compatible models from settings array', async () => {
		vi.mocked(SettingsService).mockImplementation(function () {
			return {
				readSingleton: vi.fn().mockResolvedValue({
					ai_openai_compatible_models: [{ id: 'model-1' }, { id: 'model-2' }],
				}),
			} as any;
		});

		const result = await collectFeatures(mockDb, mockSchema);
		expect(result.ai.providers.openai_compatible.models.count).toBe(2);
	});

	test('defaults transformations to all', async () => {
		const result = await collectFeatures(mockDb, mockSchema);
		expect(result.files.transformations).toBe('all');
	});

	test('ai.enabled is false when AI_ENABLED is false', async () => {
		const result = await collectFeatures(mockDb, mockSchema);
		expect(result.ai.enabled).toBe(false);
	});

	test('ai.enabled is false when AI_ENABLED is true but no api keys configured', async () => {
		const { useEnv } = await import('@directus/env');
		vi.mocked(useEnv).mockReturnValue({ AI_ENABLED: true } as any);

		const result = await collectFeatures(mockDb, mockSchema);
		expect(result.ai.enabled).toBe(false);
	});

	test('ai.enabled is true when AI_ENABLED is true and an api key is configured', async () => {
		const { useEnv } = await import('@directus/env');
		vi.mocked(useEnv).mockReturnValue({ AI_ENABLED: true } as any);

		vi.mocked(SettingsService).mockImplementation(function () {
			return {
				readSingleton: vi.fn().mockResolvedValue({
					ai_openai_api_key: 'sk-test',
				}),
			} as any;
		});

		const result = await collectFeatures(mockDb, mockSchema);
		expect(result.ai.enabled).toBe(true);
	});
});
