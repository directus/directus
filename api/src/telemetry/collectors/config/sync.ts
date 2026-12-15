import type { TelemetryConfig } from '../../types/report.js';

export function collectSyncStore(env: Record<string, unknown>): TelemetryConfig['synchronization'] {
	const store = (env['SYNCHRONIZATION_STORE'] as string) ?? 'memory';
	return { store };
}
