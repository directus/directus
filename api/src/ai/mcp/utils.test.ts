import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import getDatabase from '../../database/index.js';
import { resetEnv, setEnv } from '../../test-utils/env.js';
import { clearMcpOAuthSettingCache, mcpOAuthEnvEnabled, mcpOAuthSettingEnabled } from './utils.js';

vi.mock('@directus/env', async () => {
	const { mockUseEnv } = await import('../../test-utils/env.js');

	return mockUseEnv({
		MCP_ENABLED: true,
		MCP_OAUTH_ENABLED: true,
		PUBLIC_URL: 'https://cms.example.com',
	});
});

vi.mock('../../database/index.js', () => ({
	default: vi.fn(),
}));

function mockSettingsQuery(first: ReturnType<typeof vi.fn>) {
	const select = vi.fn().mockReturnValue({ first });
	const db = vi.fn().mockReturnValue({ select });
	vi.mocked(getDatabase).mockReturnValue(db as any);
	return { db, select, first };
}

describe('mcpOAuthEnvEnabled', () => {
	beforeEach(() => {
		resetEnv();
	});

	test('returns true when MCP, MCP OAuth, and PUBLIC_URL are valid', () => {
		expect(mcpOAuthEnvEnabled()).toBe(true);
	});

	test('returns false when MCP_ENABLED is false', () => {
		setEnv({ MCP_ENABLED: false });
		expect(mcpOAuthEnvEnabled()).toBe(false);
	});

	test('returns false when MCP_OAUTH_ENABLED is false', () => {
		setEnv({ MCP_OAUTH_ENABLED: false });
		expect(mcpOAuthEnvEnabled()).toBe(false);
	});

	test('returns false when PUBLIC_URL is invalid for OAuth', () => {
		setEnv({ PUBLIC_URL: '/' });
		expect(mcpOAuthEnvEnabled()).toBe(false);
	});
});

describe('mcpOAuthSettingEnabled', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.clearAllMocks();
		clearMcpOAuthSettingCache();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	test('returns true when both settings are enabled', async () => {
		const first = vi.fn().mockResolvedValue({ mcp_enabled: 1, mcp_oauth_enabled: true });
		mockSettingsQuery(first);

		expect(await mcpOAuthSettingEnabled()).toBe(true);
	});

	test.each([
		[{ mcp_enabled: false, mcp_oauth_enabled: true }],
		[{ mcp_enabled: true, mcp_oauth_enabled: false }],
		[undefined],
	])('returns false for %j', async (row) => {
		const first = vi.fn().mockResolvedValue(row);
		mockSettingsQuery(first);

		expect(await mcpOAuthSettingEnabled()).toBe(false);
	});

	test('caches the result for 30 seconds and re-queries after TTL expires', async () => {
		const first = vi
			.fn()
			.mockResolvedValueOnce({ mcp_enabled: true, mcp_oauth_enabled: true })
			.mockResolvedValueOnce({ mcp_enabled: true, mcp_oauth_enabled: false });

		mockSettingsQuery(first);

		expect(await mcpOAuthSettingEnabled()).toBe(true);
		expect(await mcpOAuthSettingEnabled()).toBe(true);
		expect(first).toHaveBeenCalledTimes(1);

		vi.advanceTimersByTime(30_001);

		expect(await mcpOAuthSettingEnabled()).toBe(false);
		expect(first).toHaveBeenCalledTimes(2);
	});

	test('deduplicates concurrent in-flight queries', async () => {
		let resolveQuery!: (row: { mcp_enabled: boolean; mcp_oauth_enabled: boolean }) => void;

		const first = vi.fn().mockReturnValue(
			new Promise((resolve) => {
				resolveQuery = resolve;
			}),
		);

		mockSettingsQuery(first);

		const a = mcpOAuthSettingEnabled();
		const b = mcpOAuthSettingEnabled();

		expect(first).toHaveBeenCalledTimes(1);

		resolveQuery({ mcp_enabled: true, mcp_oauth_enabled: true });

		expect(await Promise.all([a, b])).toEqual([true, true]);
	});

	test('returns false without caching when the query fails', async () => {
		const first = vi
			.fn()
			.mockRejectedValueOnce(new Error('db down'))
			.mockResolvedValueOnce({ mcp_enabled: true, mcp_oauth_enabled: true });

		mockSettingsQuery(first);

		expect(await mcpOAuthSettingEnabled()).toBe(false);
		expect(await mcpOAuthSettingEnabled()).toBe(true);
		expect(first).toHaveBeenCalledTimes(2);
	});

	test('clearMcpOAuthSettingCache invalidates cached values', async () => {
		const first = vi
			.fn()
			.mockResolvedValueOnce({ mcp_enabled: true, mcp_oauth_enabled: true })
			.mockResolvedValueOnce({ mcp_enabled: true, mcp_oauth_enabled: false });

		mockSettingsQuery(first);

		expect(await mcpOAuthSettingEnabled()).toBe(true);

		clearMcpOAuthSettingCache();

		expect(await mcpOAuthSettingEnabled()).toBe(false);
		expect(first).toHaveBeenCalledTimes(2);
	});

	test('clearMcpOAuthSettingCache prevents an in-flight query from populating stale cache', async () => {
		let resolveFirst!: (row: { mcp_enabled: boolean; mcp_oauth_enabled: boolean }) => void;

		const first = vi
			.fn()
			.mockReturnValueOnce(
				new Promise((resolve) => {
					resolveFirst = resolve;
				}),
			)
			.mockResolvedValueOnce({ mcp_enabled: true, mcp_oauth_enabled: false });

		mockSettingsQuery(first);

		const staleCall = mcpOAuthSettingEnabled();
		clearMcpOAuthSettingCache();
		resolveFirst({ mcp_enabled: true, mcp_oauth_enabled: true });

		expect(await staleCall).toBe(true);
		expect(await mcpOAuthSettingEnabled()).toBe(false);
		expect(first).toHaveBeenCalledTimes(2);
	});
});
