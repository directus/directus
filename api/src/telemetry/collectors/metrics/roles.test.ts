import type { SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { RolesService } from '../../../services/roles.js';
import { collectRoleMetrics } from './roles.js';

vi.mock('../../../services/roles.js', () => ({
	RolesService: vi.fn().mockImplementation(function () {
		return {
			readByQuery: vi.fn().mockResolvedValue([]),
		};
	}),
}));

afterEach(() => {
	vi.clearAllMocks();
});

describe('collectRoleMetrics', () => {
	const mockDb = {} as Knex;
	const mockSchema = {} as SchemaOverview;

	test('returns zero count and empty distributions when no roles', async () => {
		const result = await collectRoleMetrics(mockDb, mockSchema);
		expect(result.count).toBe(0);
		expect(result.users).toEqual({ min: 0, max: 0, median: 0, mean: 0 });
		expect(result.policies).toEqual({ min: 0, max: 0, median: 0, mean: 0 });
		expect(result.children).toEqual({ min: 0, max: 0, median: 0, mean: 0 });
		expect(result.depth).toEqual({ min: 0, max: 0, median: 0, mean: 0 });
	});

	test('returns distributions when roles exist', async () => {
		vi.mocked(RolesService).mockImplementation(function () {
			return {
				readByQuery: vi.fn().mockResolvedValue([
					{ id: 'a', parent: null, users_count: '3', children_count: '1', policies_count: '2' },
					{ id: 'b', parent: 'a', users_count: '5', children_count: '0', policies_count: '1' },
				]),
			} as any;
		});

		const result = await collectRoleMetrics(mockDb, mockSchema);
		expect(result.count).toBe(2);
		expect(result.users).toEqual({ min: 3, max: 5, median: 4, mean: 4 });
		expect(result.policies).toEqual({ min: 1, max: 2, median: 2, mean: 2 });
		expect(result.children).toEqual({ min: 0, max: 1, median: 1, mean: 1 });
		expect(result.depth).toEqual({ min: 1, max: 1, median: 1, mean: 1 });
	});

	test('queries with id, parent, and count fields without emitting events', async () => {
		const mockReadByQuery = vi.fn().mockResolvedValue([]);

		vi.mocked(RolesService).mockImplementation(function () {
			return {
				readByQuery: mockReadByQuery,
			} as any;
		});

		await collectRoleMetrics(mockDb, mockSchema);

		expect(mockReadByQuery).toHaveBeenCalledWith(
			{
				fields: ['id', 'parent', 'count(users)', 'count(children)', 'count(policies)'],
				limit: -1,
			},
			{ emitEvents: false },
		);
	});
});
