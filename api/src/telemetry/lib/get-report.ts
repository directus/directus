import { getDatabase } from '../../database/index.js';
import { getSchema } from '../../utils/get-schema.js';
import { collectConfig } from '../collectors/config.js';
import { collectFeatures } from '../collectors/features.js';
import { collectLicense } from '../collectors/license.js';
import { collectApiRequestMetrics } from '../collectors/metrics/api-requests.js';
import { createExtensionsReader } from '../collectors/metrics/extensions.js';
import { collectMetrics } from '../collectors/metrics/index.js';
import { collectProject } from '../collectors/project.js';
import type { TelemetryReport } from '../types/report.js';
import { safeCollect } from '../utils/safe-collect.js';

/**
 * Create a telemetry report about the anonymous usage of the current installation.
 *
 * @param trigger What triggered this report ("startup" or "scheduled").
 */
export const getReport = async (trigger: TelemetryReport['trigger'] = 'scheduled'): Promise<TelemetryReport> => {
	const db = getDatabase();
	const schema = await getSchema({ database: db });

	// The features and the extension metrics both need the installed extensions, so they share a single read
	const readExtensions = createExtensionsReader(db, schema);

	/*
	 * Project holds the identity the report is keyed on, so it alone is allowed to fail the report. Every other
	 * section is nulled when its collector fails instead, metrics per section since collectMetrics guards each of
	 * its collectors itself.
	 */
	const [project, license, config, features, metrics, apiRequests] = await Promise.all([
		collectProject(db, schema),
		safeCollect('license', () => collectLicense(db)),
		safeCollect('config', () => collectConfig(db)),
		safeCollect('features', () => collectFeatures(db, schema, readExtensions)),
		collectMetrics(db, schema, readExtensions),
		safeCollect('metrics.api_requests', () => collectApiRequestMetrics()),
	]);

	return {
		event: 'directus.telemetry.ping.v2',
		revision: 1,
		timestamp: new Date().toISOString(),
		trigger,
		project,
		license,
		config,
		features,
		metrics: { ...metrics, api_requests: apiRequests },
	};
};
