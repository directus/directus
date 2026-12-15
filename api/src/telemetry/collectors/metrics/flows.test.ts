import type { SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { FlowsService } from '../../../services/flows.js';
import { collectFlowMetrics } from './flows.js';

vi.mock('../../../services/flows.js', () => ({
	FlowsService: vi.fn().mockImplementation(function () {
		return {
			readByQuery: vi.fn().mockResolvedValue([]),
		};
	}),
}));

afterEach(() => {
	vi.clearAllMocks();
});

describe('collectFlowMetrics', () => {
	const mockDb = {} as Knex;
	const mockSchema = {} as SchemaOverview;

	test('returns zero counts when no flows', async () => {
		const result = await collectFlowMetrics(mockDb, mockSchema);
		expect(result.active.count).toBe(0);
		expect(result.inactive.count).toBe(0);
	});

	test('separates active and inactive counts', async () => {
		vi.mocked(FlowsService).mockImplementation(function () {
			return {
				readByQuery: vi.fn().mockResolvedValue([
					{ status: 'active', countDistinct: { id: 5 } },
					{ status: 'inactive', countDistinct: { id: 3 } },
				]),
			} as any;
		});

		const result = await collectFlowMetrics(mockDb, mockSchema);
		expect(result.active.count).toBe(5);
		expect(result.inactive.count).toBe(3);
	});

	test('reads without emitting events', async () => {
		const readByQuery = vi.fn().mockResolvedValue([]);

		vi.mocked(FlowsService).mockImplementationOnce(function () {
			return { readByQuery } as any;
		});

		await collectFlowMetrics(mockDb, mockSchema);

		expect(readByQuery).toHaveBeenCalledWith(expect.anything(), { emitEvents: false });
	});
});
