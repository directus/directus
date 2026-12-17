import { useEnv } from '@directus/env';
import type { Accountability } from '@directus/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createMockRequest, createMockResponse, getRouteHandler } from '../../test-utils/controllers.js';
import { mockEnv } from './../../test-utils/env.js';

const readSingleton = vi.fn();
const handleRequest = vi.fn();

vi.mock('@directus/env', async () => {
	const { mockUseEnv } = await import('./../../test-utils/env.js');

	return mockUseEnv({
		MCP_ENABLED: true,
		MCP_OAUTH_ENABLED: true,
		PUBLIC_URL: 'https://cms.example.com',
	});
});

vi.mock('../../services/settings.js', () => ({
	SettingsService: vi.fn().mockImplementation(function () {
		return {
			readSingleton,
		};
	}),
}));

vi.mock('../../ai/mcp/index.js', () => ({
	DirectusMCP: vi.fn().mockImplementation(function () {
		return {
			handleRequest,
		};
	}),
}));

vi.mock('../../utils/project-icon.js', () => ({
	getProjectIconPng: vi.fn().mockResolvedValue(Buffer.from('png')),
}));

vi.mock('../../logger/index.js', () => ({
	useLogger: () => ({ warn: vi.fn() }),
}));

vi.mock('../../middleware/is-locked.js', () => ({
	default: vi.fn(() => (_req: unknown, _res: unknown, next: () => void) => next()),
}));

const { default: router } = await import('./index.js');
const { DirectusMCP } = await import('../../ai/mcp/index.js');
const { getProjectIconPng } = await import('../../utils/project-icon.js');

function makeAccountability(overrides: Partial<Accountability> = {}): Accountability {
	return {
		user: 'user-id',
		role: null,
		roles: [],
		admin: false,
		app: false,
		ip: null,
		...overrides,
	};
}

function mockSettings(overrides: Record<string, unknown> = {}) {
	readSingleton.mockResolvedValue({
		mcp_enabled: true,
		mcp_oauth_enabled: true,
		mcp_allow_deletes: false,
		mcp_prompts_collection: null,
		mcp_system_prompt: null,
		mcp_system_prompt_enabled: false,
		...overrides,
	});
}

describe('mcp controller', () => {
	beforeEach(() => {
		vi.clearAllMocks();

		vi.mocked(useEnv).mockReturnValue(
			mockEnv({
				MCP_ENABLED: true,
				MCP_OAUTH_ENABLED: true,
				PUBLIC_URL: 'https://cms.example.com',
			}),
		);

		mockSettings();
	});

	test('rejects OAuth accountability when MCP OAuth is disabled in settings', async () => {
		mockSettings({ mcp_oauth_enabled: false });

		const req = createMockRequest({
			accountability: makeAccountability({
				oauth: { client: 'client-id', scopes: ['mcp:access'], aud: ['https://example.com/mcp'] },
			}),
		});

		const res = createMockResponse();
		const next = vi.fn();

		const [handler] = getRouteHandler(router, 'GET', '/');
		await handler!.handle(req, res, next);

		expect(next).toHaveBeenCalledWith(expect.any(Error));
		expect(handleRequest).not.toHaveBeenCalled();
	});

	test('rejects OAuth accountability when MCP OAuth is disabled by env', async () => {
		vi.mocked(useEnv).mockReturnValue(
			mockEnv({
				MCP_OAUTH_ENABLED: false,
			}),
		);

		const req = createMockRequest({
			accountability: makeAccountability({
				oauth: { client: 'client-id', scopes: ['mcp:access'], aud: ['https://example.com/mcp'] },
			}),
		});

		const res = createMockResponse();
		const next = vi.fn();

		const [handler] = getRouteHandler(router, 'GET', '/');
		await handler!.handle(req, res, next);

		expect(next).toHaveBeenCalledWith(expect.any(Error));
		expect(handleRequest).not.toHaveBeenCalled();
	});

	test.each([
		['settings', { mcp_oauth_enabled: false }, {}],
		['env', {}, { MCP_OAUTH_ENABLED: false }],
		['invalid PUBLIC_URL', {}, { PUBLIC_URL: '/' }],
	])('rejects anonymous requests without an OAuth challenge when MCP OAuth is off in %s', async (_, settings, env) => {
		vi.mocked(useEnv).mockReturnValue(
			mockEnv({
				MCP_ENABLED: true,
				MCP_OAUTH_ENABLED: true,
				PUBLIC_URL: 'https://cms.example.com',
				...env,
			}),
		);

		mockSettings(settings);

		const req = createMockRequest({ accountability: makeAccountability({ user: null }) });
		const res = createMockResponse();
		const next = vi.fn();

		const [handler] = getRouteHandler(router, 'POST', '/');
		await handler!.handle(req, res, next);

		expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'INVALID_CREDENTIALS' }));
		expect(handleRequest).not.toHaveBeenCalled();
	});

	test('passes anonymous requests on to the OAuth challenge when MCP OAuth is on', async () => {
		const req = createMockRequest({ accountability: makeAccountability({ user: null }) });
		const res = createMockResponse();
		const next = vi.fn();

		const [handler] = getRouteHandler(router, 'GET', '/');
		await handler!.handle(req, res, next);

		expect(next).not.toHaveBeenCalled();
		expect(handleRequest).toHaveBeenCalledWith(req, res);
	});

	test('allows regular Directus accountability when MCP is enabled and MCP OAuth is disabled', async () => {
		mockSettings({ mcp_oauth_enabled: false });

		const req = createMockRequest({
			method: 'POST',
			body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
			accountability: makeAccountability(),
		});

		const res = createMockResponse();
		const next = vi.fn();

		const [handler] = getRouteHandler(router, 'POST', '/');
		await handler!.handle(req, res, next);

		expect(next).not.toHaveBeenCalled();

		expect(DirectusMCP).toHaveBeenCalledWith({
			promptsCollection: null,
			allowDeletes: false,
			systemPromptEnabled: false,
			systemPrompt: null,
			project: { name: undefined, descriptor: undefined, url: undefined, icon: expect.any(Buffer) },
		});

		expect(handleRequest).toHaveBeenCalledWith(req, res);
	});

	test('skips project icon lookup for non-initialize MCP requests', async () => {
		const req = createMockRequest({
			method: 'POST',
			body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
			accountability: makeAccountability(),
		});

		const res = createMockResponse();
		const next = vi.fn();

		const [handler] = getRouteHandler(router, 'POST', '/');
		await handler!.handle(req, res, next);

		expect(next).not.toHaveBeenCalled();
		expect(getProjectIconPng).not.toHaveBeenCalled();
		expect(handleRequest).toHaveBeenCalledWith(req, res);
	});

	test('loads project icon for server/discover MCP requests', async () => {
		const req = createMockRequest({
			method: 'POST',
			body: { jsonrpc: '2.0', id: 1, method: 'server/discover', params: {} },
			accountability: makeAccountability(),
		});

		const res = createMockResponse();
		const next = vi.fn();

		const [handler] = getRouteHandler(router, 'POST', '/');
		await handler!.handle(req, res, next);

		expect(next).not.toHaveBeenCalled();

		expect(DirectusMCP).toHaveBeenCalledWith(
			expect.objectContaining({
				project: expect.objectContaining({ icon: expect.any(Buffer) }),
			}),
		);

		expect(handleRequest).toHaveBeenCalledWith(req, res);
	});

	test('continues without an icon when project icon lookup times out', async () => {
		vi.useFakeTimers();

		try {
			vi.mocked(getProjectIconPng).mockImplementationOnce(() => new Promise(() => {}));

			const req = createMockRequest({
				method: 'POST',
				body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
				accountability: makeAccountability(),
			});

			const res = createMockResponse();
			const next = vi.fn();

			const [handler] = getRouteHandler(router, 'POST', '/');
			const pending = handler!.handle(req, res, next);

			await vi.advanceTimersByTimeAsync(2_000);
			await pending;

			expect(next).not.toHaveBeenCalled();

			expect(DirectusMCP).toHaveBeenCalledWith(
				expect.objectContaining({
					project: expect.objectContaining({ icon: undefined }),
				}),
			);

			expect(handleRequest).toHaveBeenCalledWith(req, res);
		} finally {
			vi.useRealTimers();
		}
	});

	test('continues without an icon when project icon lookup fails', async () => {
		vi.mocked(getProjectIconPng).mockRejectedValueOnce(new Error('db timeout'));

		const req = createMockRequest({
			method: 'POST',
			body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
			accountability: makeAccountability(),
		});

		const res = createMockResponse();
		const next = vi.fn();

		const [handler] = getRouteHandler(router, 'POST', '/');
		await handler!.handle(req, res, next);

		expect(next).not.toHaveBeenCalled();

		expect(DirectusMCP).toHaveBeenCalledWith({
			promptsCollection: null,
			allowDeletes: false,
			systemPromptEnabled: false,
			systemPrompt: null,
			project: { name: undefined, descriptor: undefined, url: undefined, icon: undefined },
		});

		expect(handleRequest).toHaveBeenCalledWith(req, res);
	});
});
