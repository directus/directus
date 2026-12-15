import { toArray } from '@directus/utils';
import { getAuthProviders } from '../../../utils/get-auth-providers.js';
import { getConfigFromEnv } from '../../../utils/get-config-from-env.js';
import type { TelemetryConfig } from '../../types/report.js';
import { classifyIssuer } from '../../utils/classify-issuer.js';

export function collectAuthProviders(env: Record<string, unknown>): TelemetryConfig['auth'] {
	const configured = toArray(env['AUTH_PROVIDERS'] as string)
		.map((name) => name.trim())
		.filter(Boolean);

	const resolvedProviders = getAuthProviders();
	const providerDrivers = new Map(resolvedProviders.map((provider) => [provider.name.toLowerCase(), provider.driver]));

	const drivers = new Set<string>();
	const issuers = new Set<string>();

	if (!env['AUTH_DISABLE_DEFAULT']) {
		drivers.add('local');
	}

	for (const name of configured) {
		const prefix = `AUTH_${name.toUpperCase()}_`;
		const driver = providerDrivers.get(name.toLowerCase()) ?? getConfigFromEnv(prefix)['driver'];
		if (driver) drivers.add(String(driver));

		const url = (env[`${prefix}AUTHORIZE_URL`] ?? env[`${prefix}ISSUER_URL`] ?? env[`${prefix}CLIENT_URL`]) as
			| string
			| undefined;

		const issuer = classifyIssuer(url);
		if (issuer) issuers.add(issuer);
	}

	return { providers: Array.from(drivers), issuers: Array.from(issuers) };
}
