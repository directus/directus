import type { Aggregate, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { getRowKeyColumns } from '../../../../versioning/schema.js';

interface ApplyAggregateOptions {
	hasJoins: boolean;
	hasMultiRelationalFilter: boolean;
	hasMultiRelationalSort: boolean;
}

/**
 * Add the aggregate functions of the query to its select, each as a column named `<operation>->field`, or just
 * `<operation>` for `countAll` and `count: ['*']`. When o2m/o2a joins of a relational filter or sort duplicate the rows
 * of the collection, the "count items" operations count distinct rows instead.
 *
 * @example
 * ```ts
 * applyAggregate(knex, schema, dbQuery, { count: ['*'], sum: ['price'] }, 'articles', options);
 * // select count(*) as "count", sum("articles"."price") as "sum->price"
 * ```
 */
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
	const [key, liveKey] = getRowKeyColumns(schema, collection) as [string, string | undefined];

	const countRows = (alias: string, withPrimaryKey = false) => {
		if (!liveKey) {
			dbQuery.countDistinct(`${collection}.${key}`, { as: alias });
			return;
		}

		// In a union collection the primary key repeats across the versions of an item, so the version rows are
		// counted by their version id and the live rows, whose version id is null, by their primary key. Only version
		// rows can lack a primary key, so `withPrimaryKey` just needs to filter the first sum.
		//
		// For example, joins that yield these rows count 3 items, or 2 with `withPrimaryKey`:
		// | version_id | id   |
		// | null       | 1    | live item 1
		// | null       | 1    | live item 1, duplicated by a join
		// | 10         | 1    | version 10 of item 1
		// | 11         | null | version 11 of an item that doesn't exist yet
		dbQuery.select(
			knex.raw(
				`count(distinct case when :key: is not null${withPrimaryKey ? ' and :liveKey: is not null' : ''} then :key: end) + count(distinct case when :key: is null then :liveKey: end) as :alias:`,
				{ key: `${collection}.${key}`, liveKey: `${collection}.${liveKey}`, alias },
			),
		);
	};

	for (const [operation, fields] of Object.entries(aggregate)) {
		if (!fields) continue;

		if (operation === 'countAll') {
			if (dedupeCount) countRows('countAll');
			else dbQuery.count('*', { as: 'countAll' });
			continue;
		}

		for (const field of fields) {
			if (operation === 'count' && field === '*') {
				if (dedupeCount) countRows('count');
				else dbQuery.count('*', { as: 'count' });
				continue;
			}

			if (operation === 'count' && dedupeCount && field === primaryKey) {
				// The join duplicates the primary key; count distinct for the true item count.
				countRows(`count->${field}`, true);
				continue;
			}

			if (operation === 'countDistinct' && !hasJoins && !liveKey && primaryKey === field) {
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
