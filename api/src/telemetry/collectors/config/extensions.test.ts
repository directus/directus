import { describe, expect, test } from 'vitest';
import { collectExtensionsConfig } from './extensions.js';

const defaults = {
	EXTENSIONS_MUST_LOAD: false,
	EXTENSIONS_AUTO_RELOAD: false,
	EXTENSIONS_ROLLDOWN: false,
};

describe('collectExtensionsConfig', () => {
	test('returns all defaults when nothing is configured', () => {
		expect(collectExtensionsConfig({ ...defaults })).toEqual({
			must_load: false,
			auto_reload: false,
			cache_ttl: null,
			limit: null,
			rolldown: false,
			storage_max_concurrency: null,
		});
	});

	test('reads the storage sync concurrency', () => {
		expect(collectExtensionsConfig({ EXTENSIONS_STORAGE_MAX_CONCURRENCY: 20 }).storage_max_concurrency).toBe(20);
	});

	test('returns configured boolean values', () => {
		const result = collectExtensionsConfig({
			...defaults,
			EXTENSIONS_MUST_LOAD: true,
			EXTENSIONS_AUTO_RELOAD: true,
			EXTENSIONS_ROLLDOWN: true,
		});

		expect(result.must_load).toBe(true);
		expect(result.auto_reload).toBe(true);
		expect(result.rolldown).toBe(true);
	});

	test('returns cache_ttl in milliseconds when set', () => {
		const result = collectExtensionsConfig({ ...defaults, EXTENSIONS_CACHE_TTL: 600_000 });
		expect(result.cache_ttl).toBe(600_000);
	});

	test('returns limit as number when set', () => {
		const result = collectExtensionsConfig({ ...defaults, EXTENSIONS_LIMIT: '50' });
		expect(result.limit).toBe(50);
	});
});
