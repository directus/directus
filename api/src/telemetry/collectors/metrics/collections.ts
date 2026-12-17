import { isSystemCollection } from '@directus/system-data';
import type { SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import type { CollectionMetrics } from '../../types/report.js';
import { getItemCount } from '../../utils/get-item-count.js';
import { distributionFromCounts, emptyDistribution } from '../../utils/stats.js';

/**
 * The per collection counts are already read for the distributions, so the report wide totals are
 * summed from them here rather than counted again with separate queries.
 */
export interface CollectionMetricsResult {
	collections: CollectionMetrics;
	totals: {
		items: number;
		fields: number;
		shares: number;
	};
}

type Accountability = 'all' | 'activity' | 'none';

export async function collectCollectionMetrics(db: Knex, schema: SchemaOverview): Promise<CollectionMetricsResult> {
	const userCollections = Object.values(schema.collections).filter((c) => !isSystemCollection(c.collection));
	const collectionNames = userCollections.map((c) => c.collection);

	if (collectionNames.length === 0) {
		return {
			collections: {
				count: 0,
				shares: emptyDistribution(),
				fields: emptyDistribution(),
				items: emptyDistribution(),
				versioned: { count: 0, items: emptyDistribution() },
				archive_app_filter: { count: 0, items: emptyDistribution() },
				activity: {
					all: { count: 0, items: emptyDistribution() },
					activity: { count: 0, items: emptyDistribution() },
					none: { count: 0, items: emptyDistribution() },
				},
			},
			totals: { items: 0, fields: 0, shares: 0 },
		};
	}

	const tasks = collectionNames.map((collection) => ({ collection }) as const);

	const [itemCountMap, collectionMeta, sharesPerCollection] = await Promise.all([
		getItemCount(db, tasks),
		db('directus_collections')
			.select<
				Array<{
					collection: string;
					versioning: boolean | number;
					archive_app_filter: boolean | number;
					accountability: 'all' | 'activity' | null;
				}>
			>('collection', 'versioning', 'archive_app_filter', 'accountability')
			.whereIn('collection', collectionNames),
		db('directus_shares')
			.select('collection')
			.count<{ collection: string; count: string }[]>({ count: '*' })
			.groupBy('collection')
			.whereIn('collection', collectionNames),
	]);

	const sharesCountMap = new Map(sharesPerCollection.map((r) => [r.collection, Number(r.count)]));
	const metaMap = new Map(collectionMeta.map((r) => [r.collection, r]));

	const itemCounts: number[] = [];
	const fieldCounts: number[] = [];
	const shareCounts: number[] = [];

	const versionedItems: number[] = [];
	const archiveItems: number[] = [];
	const accountabilityItems: Record<Accountability, number[]> = { all: [], activity: [], none: [] };

	for (const collection of userCollections) {
		const meta = metaMap.get(collection.collection);
		const items = itemCountMap[collection.collection] ?? 0;

		itemCounts.push(items);
		// The schema skips directus_fields rows whose column no longer exists, which counting that table would include
		fieldCounts.push(Object.keys(collection.fields).length);
		shareCounts.push(sharesCountMap.get(collection.collection) ?? 0);

		if (meta?.versioning) versionedItems.push(items);
		if (meta?.archive_app_filter) archiveItems.push(items);

		accountabilityItems[meta?.accountability ?? 'none'].push(items);
	}

	const summarize = (counts: number[]) => ({ count: counts.length, items: distributionFromCounts(counts) });
	const sum = (counts: number[]) => counts.reduce((total, n) => total + n, 0);

	return {
		collections: {
			count: collectionNames.length,
			shares: distributionFromCounts(shareCounts),
			fields: distributionFromCounts(fieldCounts),
			items: distributionFromCounts(itemCounts),
			versioned: summarize(versionedItems),
			archive_app_filter: summarize(archiveItems),
			activity: {
				all: summarize(accountabilityItems.all),
				activity: summarize(accountabilityItems.activity),
				none: summarize(accountabilityItems.none),
			},
		},
		// Shares reference directus_collections, so the shares of the user collections are all the shares there are
		totals: { items: sum(itemCounts), fields: sum(fieldCounts), shares: sum(shareCounts) },
	};
}
