import type { ToolExecutionOptions } from 'ai';
import { describe, expect, test, vi } from 'vitest';
import { chatRequestToolsToAiSdkTools } from './chat-request-tool-to-ai-sdk-tool.js';

vi.mock('@directus/env', async () => {
	const { mockUseEnv } = await import('../../../test-utils/env.js');
	return mockUseEnv({
		MAX_PAYLOAD_SIZE: 1_048_576,
		PUBLIC_URL: 'https://directus.example',
		QUERY_LIMIT_DEFAULT: 100,
	});
});

const accountability = { app: true, admin: true, role: null, roles: [], user: 'user-id' } as any;
const schema = { collections: {} } as any;
const executionOptions = {} as ToolExecutionOptions;

describe('chatRequestToolsToAiSdkTools integration', () => {
	test('exposes root tools and routes discovered tools through the registry', async () => {
		const tools = chatRequestToolsToAiSdkTools({
			chatRequestTools: ['items'],
			accountability,
			schema,
		});

		expect(Object.keys(tools)).toEqual(['search', 'execute', 'schema']);

		expect((tools['search'] as any).inputSchema.jsonSchema).toMatchObject({
			type: 'object',
			properties: {
				query: { type: ['string', 'null'] },
				names: { type: 'array', items: { type: 'string' } },
			},
		});

		expect((tools['search'] as any).inputSchema.jsonSchema).not.toHaveProperty('oneOf');
		expect((tools['search'] as any).inputSchema.jsonSchema).not.toHaveProperty('allOf');
		expect((tools['search'] as any).inputSchema.jsonSchema).not.toHaveProperty('anyOf');

		const discoveryOutput = await tools['search']!.execute!({ query: 'items' }, executionOptions);

		expect(discoveryOutput).toMatchObject({
			data: {
				results: expect.arrayContaining([expect.objectContaining({ name: 'items', description: expect.any(String) })]),
			},
		});

		const searchOutput = await tools['search']!.execute!({ names: ['items'] }, executionOptions);

		expect(searchOutput).toMatchObject({
			data: {
				results: [
					{
						name: 'items',
						inputType: expect.any(String),
					},
				],
			},
		});

		const executeOutput = await tools['execute']!.execute!(
			{ name: 'items', input: { action: 'nope' } },
			executionOptions,
		);

		expect(executeOutput).toMatchObject({ error: { code: 'INVALID_PAYLOAD' } });
	});

	test('uses real registry read-only checks for execute approval', () => {
		const tools = chatRequestToolsToAiSdkTools({
			chatRequestTools: ['items'],
			accountability,
			schema,
			toolApprovals: { items: 'ask' },
		});

		const needsApproval = tools['execute']!.needsApproval as (args: Record<string, unknown>) => boolean;

		expect(needsApproval({ name: 'items', input: { action: 'read', collection: 'posts' } })).toBe(false);

		expect(
			needsApproval({
				name: 'items',
				input: { action: 'create', collection: 'posts', data: { title: 'Test' } },
			}),
		).toBe(true);
	});

	// Disabled tools are enforced solely through registry visibility: excluded from the mount
	// allowlist, they must neither prompt for approval nor execute.
	test('treats disabled tools as unavailable without an approval prompt', async () => {
		const tools = chatRequestToolsToAiSdkTools({
			chatRequestTools: ['items'],
			accountability,
			schema,
			toolApprovals: { items: 'disabled' },
		});

		const needsApproval = tools['execute']!.needsApproval as (args: Record<string, unknown>) => boolean;

		expect(needsApproval({ name: 'items', input: { action: 'create', collection: 'posts' } })).toBe(false);

		const output = await tools['execute']!.execute!(
			{ name: 'items', input: { action: 'read', collection: 'posts' } },
			{} as any,
		);

		expect(output).toMatchObject({ error: { code: 'UNKNOWN_TOOL', recoverable: true } });
	});
});
