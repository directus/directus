import type { SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { DashboardsService } from '../../../services/dashboards.js';
import { collectDashboardMetrics } from './dashboards.js';

vi.mock('../../../services/dashboards.js', () => ({
	DashboardsService: vi.fn().mockImplementation(function () {
		return {
			readByQuery: vi.fn().mockResolvedValue([]),
		};
	}),
}));

afterEach(() => {
	vi.clearAllMocks();
});

describe('collectDashboardMetrics', () => {
	const mockDb = {} as Knex;
	const mockSchema = {} as SchemaOverview;

	test('returns zero count when no dashboards', async () => {
		const result = await collectDashboardMetrics(mockDb, mockSchema);

		expect(result.dashboards).toStrictEqual({ count: 0, panels: { min: 0, max: 0, median: 0, mean: 0 } });
		expect(result.totals).toStrictEqual({ panels: 0 });
	});

	test('calculates the panel distribution and total', async () => {
		vi.mocked(DashboardsService).mockImplementation(function () {
			return {
				readByQuery: vi.fn().mockResolvedValue([{ panels_count: '3' }, { panels_count: '5' }, { panels_count: '1' }]),
			} as any;
		});

		const result = await collectDashboardMetrics(mockDb, mockSchema);

		expect(result.dashboards).toStrictEqual({ count: 3, panels: { min: 1, max: 5, median: 3, mean: 3 } });
		expect(result.totals).toStrictEqual({ panels: 9 });
	});

	test('reads without emitting events', async () => {
		const readByQuery = vi.fn().mockResolvedValue([]);

		vi.mocked(DashboardsService).mockImplementation(function () {
			return { readByQuery } as any;
		});

		await collectDashboardMetrics(mockDb, mockSchema);

		expect(readByQuery).toHaveBeenCalledWith(expect.anything(), { emitEvents: false });
	});
});
