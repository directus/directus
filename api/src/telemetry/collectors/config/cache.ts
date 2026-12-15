import { toBoolean } from '@directus/utils';
import type { TelemetryConfig } from '../../types/report.js';

export function collectCache(env: Record<string, unknown>): TelemetryConfig['cache'] {
	return {
		enabled: toBoolean(env['CACHE_ENABLED']),
		store: env['CACHE_STORE'] as string,
		schema_freeze: toBoolean(env['CACHE_SCHEMA_FREEZE_ENABLED']),
	};
}
