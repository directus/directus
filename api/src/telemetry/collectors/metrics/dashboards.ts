import type { SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { DashboardsService } from '../../../services/dashboards.js';
import type { DashboardMetrics } from '../../types/report.js';
import { distributionFromCounts } from '../../utils/stats.js';

/**
 * Every panel belongs to a dashboard, so the report wide panel total is summed from the per dashboard
 * counts here rather than counted again with a separate query.
 */
export interface DashboardMetricsResult {
	dashboards: DashboardMetrics;
	totals: {
		panels: number;
	};
}

export async function collectDashboardMetrics(db: Knex, schema: SchemaOverview): Promise<DashboardMetricsResult> {
	const dashboardsService = new DashboardsService({ knex: db, schema });

	const dashboards = (await dashboardsService.readByQuery(
		{
			fields: ['count(panels)'],
			limit: -1,
		},
		{ emitEvents: false },
	)) as Array<{ panels_count: string }>;

	const panelCounts = dashboards.map((d) => Number(d.panels_count ?? 0));

	return {
		dashboards: {
			count: dashboards.length,
			panels: distributionFromCounts(panelCounts),
		},
		totals: { panels: panelCounts.reduce((total, n) => total + n, 0) },
	};
}
