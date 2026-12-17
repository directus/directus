import { toArray } from '@directus/utils';
import type { TelemetryConfig } from '../../types/report.js';

export function collectStorage(env: Record<string, unknown>): TelemetryConfig['storage'] {
	const drivers = new Set<string>();

	// Only the listed locations are registered, a driver set for any other location is never used
	for (const location of toArray((env['STORAGE_LOCATIONS'] as string | undefined) ?? [])) {
		const driver = env[`STORAGE_${location.trim().toUpperCase()}_DRIVER`];

		if (driver) drivers.add(String(driver));
	}

	return { drivers: Array.from(drivers) };
}
