import { afterEach, describe, expect, test, vi } from 'vitest';
import { FlowsService } from '../../../services/flows.js';
import { resolveFlows } from './flows.js';

vi.mock('../../../utils/get-schema.js', () => ({
	getSchema: vi.fn(),
}));

vi.mock('../../../services/flows.js', () => ({
	FlowsService: vi.fn().mockImplementation(function () {
		return { updateOne: vi.fn() };
	}),
}));

afterEach(() => {
	vi.clearAllMocks();
});

describe('resolveFlows', () => {
	test('marks the flows with the license status', async () => {
		await resolveFlows(['f1', 'f2']);

		const service = vi.mocked(FlowsService).mock.results[0]!.value;

		expect(service.updateOne).toHaveBeenCalledWith('f1', { status: 'inactive-license' });
		expect(service.updateOne).toHaveBeenCalledWith('f2', { status: 'inactive-license' });
	});
});
