import { toBoolean } from '@directus/utils';
import type { TelemetryConfig } from '../../types/report.js';

export function collectRetention(env: Record<string, unknown>): TelemetryConfig['retention'] {
	return {
		enabled: toBoolean(env['RETENTION_ENABLED']),
		activity: env['ACTIVITY_RETENTION'] as string,
		revisions: env['REVISIONS_RETENTION'] as string,
		flow_logs: env['FLOW_LOGS_RETENTION'] as string,
	};
}
