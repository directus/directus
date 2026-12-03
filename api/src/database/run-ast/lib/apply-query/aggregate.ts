import type { Aggregate, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { getRowIdentity } from '../../../../versioning/schema.js';

interface ApplyAggregateOptions {
	hasJoins: boolean;
	hasMultiRelationalFilter: boolean;
	hasMultiRelationalSort: boolean;
}

export function applyAggregate(
	knex: Knex,
	schema: SchemaOverview,
	dbQuery: Knex.QueryBuilder,
	aggregate: Aggregate,
	collection: string,
	options: ApplyAggregateOptions,
): void {
	const { hasJoins, hasMultiRelationalFilter, hasMultiRelationalSort } = options;

	// o2m/o2a joins (from a relational filter or sort) multiply rows, so a plain COUNT over-counts.
	// Count distinct primary keys for the "count items" operations, matching the data query's dedup.
	const primaryKey = schema.collections[collection]!.primary;
	const dedupeCount = hasMultiRelationalFilter || hasMultiRelationalSort;
	const [key, fallback] = getRowIdentity(schema, collection) as [string, string | undefined];

	/** Count the distinct rows, only the ones where `field` isn't null if given */
	const countRows = (alias: string, field?: string) => {
		if (!fallback) {
			dbQuery.countDistinct(`${collection}.${key}`, { as: alias });
			return;
		}

		// Rows without a key are counted by their fallback
		const notNull = field ? ' and ?? is not null' : '';
		const fieldColumn = field ? [`${collection}.${field}`] : [];

		dbQuery.select(
			knex.raw(
				`count(distinct case when ?? is not null${notNull} then ?? end) + count(distinct case when ?? is null${notNull} then ?? end) as ??`,
				[
					`${collection}.${key}`,
					...fieldColumn,
					`${collection}.${key}`,
					`${collection}.${key}`,
					...fieldColumn,
					`${collection}.${fallback}`,
					alias,
				],
			),
		);
	};

	for (const [operation, fields] of Object.entries(aggregate)) {
		if (!fields) continue;

		if (operation === 'countAll' && dedupeCount) {
			countRows('countAll');
			continue;
		}

		if (operation === 'countAll') {
			dbQuery.count('*', { as: 'countAll' });
			continue;
		}

		for (const field of fields) {
			if (operation === 'count' && dedupeCount && field === '*') {
				countRows('count');
				continue;
			}

			if (operation === 'count' && dedupeCount && field === primaryKey) {
				// The join duplicates the primary key; count distinct for the true item count.
				countRows(`count->${field}`, field);
				continue;
			}

			if (operation === 'count' && field === '*') {
				dbQuery.count('*', { as: 'count' });
				continue;
			}

			if (operation === 'countDistinct' && !hasJoins && !fallback && primaryKey === field) {
				// Optimize to count as primary keys are unique, which they aren't across the versions of a union collection
				dbQuery.count(`${collection}.${field}`, { as: `countDistinct->${field}` });
				continue;
			}

			if (['count', 'countDistinct', 'avg', 'avgDistinct', 'sum', 'sumDistinct', 'min', 'max'].includes(operation)) {
				(dbQuery as any)[operation](`${collection}.${field}`, { as: `${operation}->${field}` });
			}
		}
	}
}
