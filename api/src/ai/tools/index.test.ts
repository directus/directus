import { describe, expect, test, vi } from 'vitest';
import { ALL_TOOLS } from './index.js';

vi.mock('@directus/env', async () => {
	const { mockUseEnv } = await import('../../test-utils/env.js');
	return mockUseEnv();
});

// ChatGPT's directory review rejects tools that don't set all three hints explicitly.
describe.each(ALL_TOOLS.map((tool) => [tool.name, tool] as const))('%s annotations', (_name, tool) => {
	test('sets every safety hint explicitly', () => {
		expect(typeof tool.annotations?.readOnlyHint).toBe('boolean');
		expect(typeof tool.annotations?.destructiveHint).toBe('boolean');
		expect(typeof tool.annotations?.openWorldHint).toBe('boolean');
	});

	test('matches the readOnly flag', () => {
		const readOnly = tool.readOnly === true;

		expect(tool.annotations?.readOnlyHint).toBe(readOnly);

		if (readOnly) expect(tool.annotations?.destructiveHint).toBe(false);
	});
});
