import type { AbstractServiceOptions, Query } from '@directus/types';
import { mergeFilters } from '@directus/utils';
import type { SystemQuery } from '../database/build-ast/build-ast.js';
import { getHistoryFilterQuery } from '../utils/get-history-filter-query.js';
import { ItemsService, type ReadOptions } from './items.js';

export class ActivityService extends ItemsService {
	private queryCache = new WeakMap<Query, { query: Query; systemQuery: SystemQuery | null }>();

	constructor(options: AbstractServiceOptions) {
		super('directus_activity', options);
	}

	override async readByQuery(query: Query, opts?: ReadOptions) {
		if (this.accountability === null) {
			return super.readByQuery(query, opts);
		}

		const history = this.getLimitedHistoryQuery(query);
		const filter = mergeFilters(opts?.systemQuery?.filter ?? null, history.systemQuery?.filter ?? null);

		return super.readByQuery(history.query, { ...opts, systemQuery: { filter } });
	}

	getLimitedHistoryQuery(query: Query) {
		let cachedQuery = this.queryCache.get(query);

		if (!cachedQuery) {
			cachedQuery = getHistoryFilterQuery(query, 'activity_historical_timeframe', (sinceDate) => ({
				timestamp: {
					_gte: sinceDate.toISOString(),
				},
			}));

			this.queryCache.set(query, cachedQuery);
		}

		return cachedQuery;
	}
}
