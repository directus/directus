import type { SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { RolesService } from '../../../services/roles.js';
import type { RoleMetrics } from '../../types/report.js';
import { distributionFromCounts } from '../../utils/stats.js';
import { computeDepthDistribution } from '../../utils/tree-depth.js';

export async function collectRoleMetrics(db: Knex, schema: SchemaOverview): Promise<RoleMetrics> {
	const rolesService = new RolesService({ knex: db, schema });

	const roles = (await rolesService.readByQuery(
		{
			fields: ['id', 'parent', 'count(users)', 'count(children)', 'count(policies)'],
			limit: -1,
		},
		{ emitEvents: false },
	)) as Array<{
		id: string;
		parent: string | null;
		users_count: string;
		children_count: string;
		policies_count: string;
	}>;

	return {
		count: roles.length,
		users: distributionFromCounts(roles.map((r) => Number(r.users_count ?? 0))),
		policies: distributionFromCounts(roles.map((r) => Number(r.policies_count ?? 0))),
		children: distributionFromCounts(roles.map((r) => Number(r.children_count ?? 0))),
		depth: computeDepthDistribution(roles),
	};
}
