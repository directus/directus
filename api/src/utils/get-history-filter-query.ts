import type { PassiveLimitEntitlementKey } from '@directus/license';
import type { Filter, Query } from '@directus/types';
import type { SystemQuery } from '../database/build-ast/build-ast.js';
import { getEntitlementManager } from '../license/index.js';

export type HistoryFilterBuilder = (sinceDate: Date) => Filter;

/**
 * The query limited to the license's history timeframe. The timeframe filter comes back as a system query, so the
 * caller's filter can't widen it.
 */
export function getHistoryFilterQuery(
	query: Query,
	entitlement: PassiveLimitEntitlementKey,
	buildFilter: HistoryFilterBuilder,
): { query: Query; systemQuery: SystemQuery | null } {
	const entitlementManager = getEntitlementManager();
	const limit = entitlementManager.getEntitlementLimit(entitlement);

	if (limit === null || !Number.isFinite(limit) || limit < 0) {
		return { query, systemQuery: null };
	}

	if (limit === 0) {
		return { query: { ...query, limit: 0 }, systemQuery: null };
	}

	const sinceDate = new Date(Date.now() - limit * 1000);

	return { query, systemQuery: { filter: buildFilter(sinceDate) } };
}
