import { describe, expect, test } from 'vitest';
import { collectMarketplace } from './marketplace.js';

describe('collectMarketplace', () => {
	test('returns sandbox trust and the default registry when configured as such', () => {
		expect(collectMarketplace({ MARKETPLACE_TRUST: 'sandbox' })).toEqual({ trust: 'sandbox', registry: 'default' });
	});

	test('returns all trust when configured', () => {
		expect(collectMarketplace({ MARKETPLACE_TRUST: 'all' })).toEqual({ trust: 'all', registry: 'default' });
	});

	test.each([undefined, 'Sandbox', 'anything-else'])(
		'falls back to all trust for %s, like the extension installer does',
		(trust) => {
			expect(collectMarketplace({ MARKETPLACE_TRUST: trust }).trust).toBe('all');
		},
	);

	test('returns custom registry when MARKETPLACE_REGISTRY is set', () => {
		expect(
			collectMarketplace({ MARKETPLACE_TRUST: 'sandbox', MARKETPLACE_REGISTRY: 'https://custom.example.com' }),
		).toEqual({
			trust: 'sandbox',
			registry: 'custom',
		});
	});
});
