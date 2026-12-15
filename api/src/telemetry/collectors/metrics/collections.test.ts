import type { SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { getItemCount } from '../../utils/get-item-count.js';
import { collectCollectionMetrics } from './collections.js';

vi.mock('../../utils/get-item-count.js', () => ({
	getItemCount: vi.fn().mockResolvedValue({}),
}));

afterEach(() => {
	vi.clearAllMocks();
});

/**
 * Resolves the rows of the directus_collections and directus_shares queries
 */
function mockKnex(rows: { directus_collections?: unknown[]; directus_shares?: unknown[] }) {
	return vi.fn((table: keyof typeof rows) => ({
		select: vi.fn().mockReturnThis(),
		count: vi.fn().mockReturnThis(),
		groupBy: vi.fn().mockReturnThis(),
		whereIn: vi.fn().mockResolvedValue(rows[table] ?? []),
	})) as unknown as Knex;
}

function mockSchema(collections: Record<string, string[]>) {
	return {
		collections: Object.fromEntries(
			Object.entries(collections).map(([collection, fields]) => [
				collection,
				{ collection, fields: Object.fromEntries(fields.map((field) => [field, { field }])) },
			]),
		),
	} as unknown as SchemaOverview;
}

describe('collectCollectionMetrics', () => {
	test('returns zeroes when no user collections', async () => {
		const result = await collectCollectionMetrics({} as Knex, mockSchema({ directus_users: ['id'] }));

		expect(result.collections.count).toBe(0);
		expect(result.totals).toStrictEqual({ items: 0, fields: 0, shares: 0 });
	});

	test('counts user collections, including custom ones with a directus_ prefix', async () => {
		const schema = mockSchema({
			directus_users: ['id', 'email'],
			articles: ['id'],
			directus_custom: ['id'],
		});

		const result = await collectCollectionMetrics(mockKnex({}), schema);

		expect(result.collections.count).toBe(2);

		expect(getItemCount).toHaveBeenCalledWith(expect.anything(), [
			{ collection: 'articles' },
			{ collection: 'directus_custom' },
		]);
	});

	test('sums the item, field and share totals from the per collection counts', async () => {
		vi.mocked(getItemCount).mockResolvedValueOnce({ articles: 10, authors: 4 });

		const db = mockKnex({
			directus_shares: [
				{ collection: 'articles', count: '2' },
				{ collection: 'authors', count: '1' },
			],
		});

		const result = await collectCollectionMetrics(
			db,
			mockSchema({ articles: ['id', 'title', 'author'], authors: ['id', 'name'], directus_users: ['id'] }),
		);

		expect(result.totals).toStrictEqual({ items: 14, fields: 5, shares: 3 });
		expect(result.collections.items).toStrictEqual({ min: 4, max: 10, median: 7, mean: 7 });
		expect(result.collections.fields).toStrictEqual({ min: 2, max: 3, median: 3, mean: 3 });
		expect(result.collections.shares).toStrictEqual({ min: 1, max: 2, median: 2, mean: 2 });
	});

	test('groups the item counts by versioning, archive filter and accountability', async () => {
		vi.mocked(getItemCount).mockResolvedValueOnce({ articles: 10, authors: 4, tags: 1 });

		const db = mockKnex({
			directus_collections: [
				{ collection: 'articles', versioning: 1, archive_app_filter: true, accountability: 'all' },
				{ collection: 'authors', versioning: false, archive_app_filter: 0, accountability: 'activity' },
				{ collection: 'tags', versioning: false, archive_app_filter: false, accountability: null },
			],
		});

		const result = await collectCollectionMetrics(db, mockSchema({ articles: ['id'], authors: ['id'], tags: ['id'] }));

		expect(result.collections.versioned).toStrictEqual({
			count: 1,
			items: { min: 10, max: 10, median: 10, mean: 10 },
		});

		expect(result.collections.archive_app_filter.count).toBe(1);
		expect(result.collections.activity.all.count).toBe(1);
		expect(result.collections.activity.activity.count).toBe(1);
		expect(result.collections.activity.none.count).toBe(1);
	});
});
