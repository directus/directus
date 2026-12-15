import type { TelemetryConfig } from '../../types/report.js';

export function collectEmail(env: Record<string, unknown>): TelemetryConfig['email'] {
	return { transport: env['EMAIL_TRANSPORT'] as string };
}
