import { DEFAULT_REGISTRY } from '@directus/extensions-registry';
import type { TelemetryConfig } from '../../types/report.js';

export function collectMarketplace(env: Record<string, unknown>): TelemetryConfig['marketplace'] {
	// Extensions are only installed sandboxed when the trust is exactly 'sandbox', anything else installs them all
	const trust = env['MARKETPLACE_TRUST'] === 'sandbox' ? 'sandbox' : 'all';

	const registry =
		env['MARKETPLACE_REGISTRY'] &&
		typeof env['MARKETPLACE_REGISTRY'] === 'string' &&
		env['MARKETPLACE_REGISTRY'] !== DEFAULT_REGISTRY
			? 'custom'
			: 'default';

	return { trust, registry };
}
