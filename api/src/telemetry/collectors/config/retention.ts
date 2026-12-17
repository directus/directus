import { toBoolean } from '@directus/utils';
import type { TelemetryConfig } from '../../types/report.js';
import { numberOrNull } from '../../utils/env-value.js';

export function collectRetention(env: Record<string, unknown>): TelemetryConfig['retention'] {
	return {
		enabled: toBoolean(env['RETENTION_ENABLED']),
		activity: numberOrNull(env['ACTIVITY_RETENTION']),
		revisions: numberOrNull(env['REVISIONS_RETENTION']),
		flow_logs: numberOrNull(env['FLOW_LOGS_RETENTION']),
	};
}
