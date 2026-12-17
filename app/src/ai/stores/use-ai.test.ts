import type { OpenRouterModel } from '@directus/ai';
import { createTestingPinia } from '@pinia/testing';
import { lastAssistantMessageIsCompleteWithToolCalls, type UIMessage } from 'ai';
import { setActivePinia } from 'pinia';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { nextTick, reactive, ref } from 'vue';
import { useAiStore } from './use-ai';
import { useAiContextStore } from './use-ai-context';
import { useAiToolsStore } from './use-ai-tools';

let lastChatConfig: any;
let lastTransportConfig: any;
let sessionMessagesRef: { value: UIMessage[] } | undefined;

const mockServerInfo = vi.hoisted(() => ({ ai_providers: ['openai'] as string[] }));

const mockSettings = vi.hoisted(() => ({
	ai_openai_allowed_models: ['gpt-4o-mini', 'gpt-5-nano'],
	ai_anthropic_allowed_models: null,
	ai_google_allowed_models: null,
	ai_openrouter_models: null as OpenRouterModel[] | null,
	ai_openai_compatible_models: null,
}));

vi.mock('@vueuse/core', () => {
	return {
		createEventHook: vi.fn(() => {
			const listeners = new Set<(...args: unknown[]) => void>();

			return {
				on: (callback: (...args: unknown[]) => void) => {
					listeners.add(callback);
					return () => listeners.delete(callback);
				},
				trigger: (...args: unknown[]) => {
					for (const listener of listeners) {
						listener(...args);
					}
				},
			};
		}),
		useLocalStorage: vi.fn((_key: string, initialValue: unknown) => ref(initialValue)),
		useSessionStorage: vi.fn((_key: string, initialValue: UIMessage[]) => {
			const cloned = JSON.parse(JSON.stringify(initialValue ?? [])) as UIMessage[];
			sessionMessagesRef = ref(cloned);
			return sessionMessagesRef;
		}),
	};
});

// Mock dependencies
vi.mock('@/stores/settings', () => ({
	useSettingsStore: vi.fn(() => ({
		settings: mockSettings,
	})),
}));

vi.mock('@/stores/server', () => ({
	useServerStore: vi.fn(() => ({
		info: mockServerInfo,
	})),
}));

vi.mock('@/views/private/private-view/stores/sidebar', () => ({
	useSidebarStore: vi.fn(() => ({
		expand: vi.fn(),
		onCollapse: vi.fn(),
	})),
}));

vi.mock('vue-router', () => ({
	useRoute: () => ({
		path: '/content/articles',
		params: {},
	}),
}));

vi.mock('@ai-sdk/vue', () => {
	return {
		Chat: vi.fn().mockImplementation(function (config: any) {
			lastChatConfig = config;

			// Create a reactive messages array so watchers in the store (e.g. the system-tool-result
			// dispatcher) react to pushes the way they do against the real Chat instance.
			const messages = reactive(config?.messages || []);

			return {
				messages,
				status: 'idle',
				error: null,
				sendMessage: vi.fn(() => Promise.resolve()),
				clearError: vi.fn(),
				regenerate: vi.fn(),
				stop: vi.fn(),
				addToolResult: vi.fn(),
				addToolApprovalResponse: vi.fn(() => Promise.resolve()),
			};
		}),
	};
});

vi.mock('ai', () => ({
	DefaultChatTransport: vi.fn(function (config: any) {
		lastTransportConfig = config;
		return config;
	}),
	lastAssistantMessageIsCompleteWithToolCalls: vi.fn(),
}));

beforeEach(() => {
	setActivePinia(
		createTestingPinia({
			createSpy: vi.fn,
			stubActions: false,
		}),
	);

	// Clear localStorage and sessionStorage before each test
	localStorage.clear();
	sessionStorage.clear();
	lastChatConfig = undefined;
	lastTransportConfig = undefined;
	sessionMessagesRef = undefined;
	mockServerInfo.ai_providers = ['openai'];
	mockSettings.ai_openrouter_models = null;
});

describe('useAiStore', () => {
	describe('loading states', () => {
		test('tracks submission preparation while context/files are prepared', async () => {
			const aiStore = useAiStore();
			const contextStore = useAiContextStore();

			aiStore.input = 'Summarize this';

			let resolveFetchContextData: ((value: any[]) => void) | undefined;

			const fetchContextDataPromise = new Promise<any[]>((resolve) => {
				resolveFetchContextData = resolve;
			});

			vi.spyOn(contextStore, 'fetchContextData').mockReturnValue(fetchContextDataPromise as any);
			vi.spyOn(contextStore, 'uploadPendingFiles').mockResolvedValue([]);

			const submitPromise = aiStore.submit();

			expect(aiStore.isPreparingSubmission).toBe(true);
			expect(aiStore.isUiLoading).toBe(true);
			expect(aiStore.showAssistantLoadingIndicator).toBe(false);

			resolveFetchContextData?.([]);
			await submitPromise;

			expect(aiStore.isPreparingSubmission).toBe(false);
			expect(aiStore.isUiLoading).toBe(false);
			expect(aiStore.showAssistantLoadingIndicator).toBe(false);
		});

		test('shows pending tool execution when assistant tool input is still in progress', () => {
			const aiStore = useAiStore();

			aiStore.chat.messages.push({
				id: '1',
				role: 'assistant',
				parts: [{ type: 'tool-items', toolCallId: 'call-1', state: 'input-available', input: {} } as any],
			});

			expect(aiStore.isAwaitingToolExecution).toBe(true);
			expect(aiStore.hasPendingToolCall).toBe(false);
			expect(aiStore.isUiLoading).toBe(true);
			expect(aiStore.showAssistantLoadingIndicator).toBe(true);
		});

		test('does not treat approval-requested tool state as execution-in-progress', () => {
			const aiStore = useAiStore();

			aiStore.chat.messages.push({
				id: '1',
				role: 'assistant',
				parts: [{ type: 'tool-items', toolCallId: 'call-1', state: 'approval-requested', input: {} } as any],
			});

			expect(aiStore.hasPendingToolCall).toBe(true);
			expect(aiStore.isAwaitingToolExecution).toBe(false);
			expect(aiStore.isUiLoading).toBe(false);
			expect(aiStore.showAssistantLoadingIndicator).toBe(false);
		});

		test('treats pending approvals as approval-requested when state is input-available', () => {
			const aiStore = useAiStore();

			aiStore.chat.messages.push({
				id: '1',
				role: 'assistant',
				parts: [
					{
						type: 'tool-schema',
						toolCallId: 'call-1',
						state: 'input-available',
						input: {},
						approval: { id: 'approval-1' },
					},
				],
			} as any);

			expect(aiStore.hasPendingToolCall).toBe(true);
			expect(aiStore.isAwaitingToolExecution).toBe(false);
			expect(aiStore.isUiLoading).toBe(false);
		});
	});

	describe('tool approval auto-send', () => {
		test('normalizes pending approval state before approving', () => {
			const aiStore = useAiStore();

			aiStore.chat.messages.push({
				id: '1',
				role: 'assistant',
				parts: [
					{
						type: 'tool-schema',
						toolCallId: 'call-1',
						state: 'input-available',
						input: {},
						approval: { id: 'approval-1' },
					},
				],
			} as any);

			aiStore.approveToolCall('approval-1');

			expect((aiStore.chat.messages[0]!.parts[0] as any).state).toBe('approval-requested');
			expect(aiStore.chat.addToolApprovalResponse).toHaveBeenCalledWith({ id: 'approval-1', approved: true });
		});

		test('auto-sends when a provider-executed tool approval is responded', () => {
			useAiStore();

			vi.mocked(lastAssistantMessageIsCompleteWithToolCalls).mockReturnValue(false);

			const shouldSend = lastChatConfig.sendAutomaticallyWhen({
				messages: [
					{
						id: '1',
						role: 'assistant',
						parts: [
							{
								type: 'tool-schema',
								toolCallId: 'call-1',
								state: 'approval-responded',
								input: {},
								providerExecuted: true,
								approval: { id: 'approval-1', approved: true },
							},
						],
					},
				],
			});

			expect(shouldSend).toBe(true);
		});

		test('does not auto-send if a tool in the same step is still pending', () => {
			useAiStore();

			vi.mocked(lastAssistantMessageIsCompleteWithToolCalls).mockReturnValue(false);

			const shouldSend = lastChatConfig.sendAutomaticallyWhen({
				messages: [
					{
						id: '1',
						role: 'assistant',
						parts: [
							{
								type: 'tool-schema',
								toolCallId: 'call-1',
								state: 'approval-responded',
								input: {},
								providerExecuted: true,
								approval: { id: 'approval-1', approved: true },
							},
							{
								type: 'tool-items',
								toolCallId: 'call-2',
								state: 'input-available',
								input: {},
								providerExecuted: false,
							},
						],
					},
				],
			});

			expect(shouldSend).toBe(false);
		});
	});

	describe('system tool result dispatch', () => {
		// Directus tools all run through the root `execute` tool, so the inner identity lives in
		// `input.name`. If the dispatcher reads the `tool-execute` part type instead, the refresh
		// hooks (collections/fields/relations re-hydrate, current item/list refetch) never fire
		// after the AI changes the schema or an item — the bug this guards against.
		test('fires the refresh hook with the unwrapped inner tool name and input for execute calls', async () => {
			const aiStore = useAiStore();
			const toolsStore = useAiToolsStore();

			const handler = vi.fn();
			toolsStore.onSystemToolResult(handler);

			aiStore.chat.messages.push({
				id: '1',
				role: 'assistant',
				parts: [
					{
						type: 'tool-execute',
						toolCallId: 'call-1',
						state: 'output-available',
						input: { name: 'collections', input: { action: 'create', collection: 'articles' } },
						output: { ok: true },
					},
				],
			} as any);

			await nextTick();

			expect(handler).toHaveBeenCalledTimes(1);
			expect(handler).toHaveBeenCalledWith('collections', { action: 'create', collection: 'articles' }, { ok: true });
		});

		test('ignores root tools that are not system tools', async () => {
			const aiStore = useAiStore();
			const toolsStore = useAiToolsStore();

			const handler = vi.fn();
			toolsStore.onSystemToolResult(handler);

			aiStore.chat.messages.push({
				id: '1',
				role: 'assistant',
				parts: [
					{ type: 'tool-search', toolCallId: 'c1', state: 'output-available', input: { query: 'x' }, output: {} },
					{ type: 'tool-execute', toolCallId: 'c2', state: 'output-available', input: { name: 'execute' }, output: {} },
				],
			} as any);

			await nextTick();

			expect(handler).not.toHaveBeenCalled();
		});
	});

	describe('message sanitization', () => {
		test('sanitizes data/blob file URLs before transport send', () => {
			useAiStore();

			const request = {
				body: {},
				messages: [
					{
						id: '1',
						role: 'user',
						parts: [
							{ type: 'file', mediaType: 'image/png', filename: 'a.png', url: 'data:image/png;base64,abc' },
							{ type: 'file', mediaType: 'image/png', filename: 'b.png', url: 'blob:http://localhost/123' },
							{ type: 'file', mediaType: 'image/png', filename: 'c.png', url: '/assets/abc' },
						],
					},
				],
			};

			const result = lastTransportConfig.prepareSendMessagesRequest(request);
			const parts = result.body.messages[0].parts;

			expect(parts[0].url).toBe('');
			expect(parts[1].url).toBe('');
			expect(parts[2].url).toBe('/assets/abc');
		});

		test('does not send stale approvals for non-configurable root tools', () => {
			useAiStore();
			const toolsStore = useAiToolsStore();

			toolsStore.toolApprovals['schema'] = 'always';
			toolsStore.setToolApprovalMode('items', 'always');

			const body = lastTransportConfig.body();

			expect(body.toolApprovals).toEqual({ items: 'always' });
		});

		test('sanitizes stored message file URLs on finish', () => {
			const aiStore = useAiStore();

			aiStore.chat.messages.push({
				id: '1',
				role: 'user',
				parts: [
					{ type: 'file', mediaType: 'image/png', filename: 'a.png', url: 'data:image/png;base64,abc' } as any,
					{ type: 'file', mediaType: 'image/png', filename: 'b.png', url: 'blob:http://localhost/123' } as any,
					{ type: 'file', mediaType: 'image/png', filename: 'c.png', url: '/assets/abc' } as any,
				],
			});

			lastChatConfig.onFinish({ isAbort: false, message: { parts: [] } });
			const parts = sessionMessagesRef?.value[0]?.parts as Array<{ url: string }> | undefined;

			expect(parts).toBeDefined();
			if (!parts) return;

			expect(parts[0].url).toBe('');
			expect(parts[1].url).toBe('');
			expect(parts[2].url).toBe('/assets/abc');
		});
	});

	describe('supportsFileUpload', () => {
		test('is true for a provider with a files API', () => {
			const aiStore = useAiStore();

			expect(aiStore.selectedModel?.provider).toBe('openai');
			expect(aiStore.supportsFileUpload).toBe(true);
		});

		test('is false when no model is available', () => {
			mockServerInfo.ai_providers = [];

			const aiStore = useAiStore();

			expect(aiStore.selectedModel).toBeNull();
			expect(aiStore.supportsFileUpload).toBe(false);
		});
	});

	describe('openrouter', () => {
		test('lists the saved models and disables file uploads', () => {
			mockServerInfo.ai_providers = ['openrouter'];

			mockSettings.ai_openrouter_models = [
				{ id: 'openai/gpt-6-luna', name: 'GPT-6 Luna', context: 1_050_000 },
				{ id: 'anthropic/claude-haiku-4.5', name: 'Claude Haiku 4.5' },
			];

			const aiStore = useAiStore();

			expect(aiStore.models.map((model) => model.name)).toEqual(['GPT-6 Luna', 'Claude Haiku 4.5']);
			expect(aiStore.selectedModel?.provider).toBe('openrouter');
			expect(aiStore.supportsFileUpload).toBe(false);
		});
	});

	describe('reset', () => {
		test('aborts any in-flight request before clearing the conversation', () => {
			const aiStore = useAiStore();

			aiStore.chat.messages.push({ id: '1', role: 'user', parts: [{ type: 'text', text: 'Hello' }] });

			aiStore.reset();

			expect(aiStore.chat.stop).toHaveBeenCalledTimes(1);
			expect(aiStore.chat.messages.length).toBe(0);
		});
	});

	describe('dehydrate', () => {
		test('should clear all messages', async () => {
			const aiStore = useAiStore();

			// Simulate having messages by directly manipulating the chat.messages array
			// In the real implementation, chat.messages would have data
			const testMessages: UIMessage[] = [
				{ id: '1', role: 'user', parts: [{ type: 'text', text: 'Hello' }] },
				{ id: '2', role: 'assistant', parts: [{ type: 'text', text: 'Hi there!' }] },
			];

			// Push messages to the chat's messages array
			aiStore.chat.messages.push(...testMessages);

			// Verify messages were added
			expect(aiStore.chat.messages.length).toBe(2);
			expect(aiStore.messages.length).toBe(2);

			await aiStore.dehydrate();

			// After dehydrate, messages should be cleared via reset()
			expect(aiStore.chat.messages.length).toBe(0);
			expect(aiStore.messages.length).toBe(0);
		});

		test('should reset input to empty string', async () => {
			const aiStore = useAiStore();

			// Set input
			aiStore.input = 'Some input text';

			expect(aiStore.input).toBe('Some input text');

			await aiStore.dehydrate();

			expect(aiStore.input).toBe('');
		});

		test('should reset tool approvals to empty object', async () => {
			const aiStore = useAiStore();
			const toolsStore = useAiToolsStore();

			// Set some tool approvals
			toolsStore.setToolApprovalMode('items', 'always');
			toolsStore.setToolApprovalMode('files', 'ask');

			expect(Object.keys(toolsStore.toolApprovals).length).toBeGreaterThan(0);

			await aiStore.dehydrate();

			expect(toolsStore.toolApprovals).toEqual({});
		});

		test('should reset selected model to default', async () => {
			const aiStore = useAiStore();

			// The default model should be set based on available providers
			const defaultModel = aiStore.models[0];

			if (defaultModel) {
				// Select a different model (if there are multiple)
				if (aiStore.models.length > 1) {
					const alternativeModel = aiStore.models[1];

					if (alternativeModel) {
						aiStore.selectModel(alternativeModel);
						expect(aiStore.selectedModel?.model).not.toBe(defaultModel.model);
					}
				}

				await aiStore.dehydrate();

				// After dehydrate, should reset to default
				if (aiStore.models[0]) {
					expect(aiStore.selectedModel?.provider).toBe(aiStore.models[0].provider);
					expect(aiStore.selectedModel?.model).toBe(aiStore.models[0].model);
				}
			} else {
				// If no models available, selectedModel should be null
				await aiStore.dehydrate();
				expect(aiStore.selectedModel).toBeNull();
			}
		});

		test('should close chat window', async () => {
			const aiStore = useAiStore();

			// Open chat window
			aiStore.chatOpen = true;

			expect(aiStore.chatOpen).toBe(true);

			await aiStore.dehydrate();

			expect(aiStore.chatOpen).toBe(false);
		});

		test('should reset all state together', async () => {
			const aiStore = useAiStore();

			// Set up some state
			const toolsStore = useAiToolsStore();

			aiStore.input = 'Test input';
			aiStore.chatOpen = true;
			toolsStore.setToolApprovalMode('items', 'always');
			aiStore.chat.messages.push({ id: '1', role: 'user', parts: [{ type: 'text', text: 'Hello' }] });

			await aiStore.dehydrate();

			// Verify everything is reset
			expect(aiStore.messages.length).toBe(0);
			expect(aiStore.input).toBe('');
			expect(toolsStore.toolApprovals).toEqual({});
			expect(aiStore.chatOpen).toBe(false);
		});
	});

	describe('transport URL', () => {
		test('resolves chat endpoint against root path when hosted at origin root', () => {
			const originalHref = window.location.href;

			try {
				window.location.href = 'https://example.com/admin/content';
				useAiStore();
				expect(lastTransportConfig.api).toBe('/ai/chat');
			} finally {
				window.location.href = originalHref;
			}
		});

		test('resolves chat endpoint against subpath when hosted under a PUBLIC_URL subpath', () => {
			const originalHref = window.location.href;

			try {
				window.location.href = 'https://example.com/api/admin/content';
				useAiStore();
				expect(lastTransportConfig.api).toBe('/api/ai/chat');
			} finally {
				window.location.href = originalHref;
			}
		});
	});
});
