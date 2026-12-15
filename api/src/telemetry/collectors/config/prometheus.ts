import { toBoolean } from '@directus/utils';
import type { TelemetryConfig } from '../../types/report.js';

export function collectPrometheus(env: Record<string, unknown>): TelemetryConfig['prometheus'] {
	return { enabled: toBoolean(env['METRICS_ENABLED']) };
}
