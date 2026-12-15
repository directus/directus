import type { Knex } from 'knex';
import { getHelpers } from '../../../database/helpers/index.js';
import { getDatabaseClient } from '../../../database/index.js';
import type { TelemetryConfig } from '../../types/report.js';

export async function collectDatabase(db: Knex): Promise<TelemetryConfig['database']> {
	const helpers = getHelpers(db);
	const server = await helpers.schema.getVersion();

	return {
		driver: getDatabaseClient(),
		vendor: server?.vendor ?? null,
		version: server?.version ?? null,
	};
}
