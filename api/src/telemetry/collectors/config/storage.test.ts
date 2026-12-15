import { describe, expect, test } from 'vitest';
import { collectStorage } from './storage.js';

describe('collectStorage', () => {
	test('returns empty drivers when no storage locations are configured', () => {
		expect(collectStorage({})).toEqual({ drivers: [] });
	});

	test('collects the driver of each configured location', () => {
		const result = collectStorage({
			STORAGE_LOCATIONS: 'local,s3,gcs',
			STORAGE_LOCAL_DRIVER: 'local',
			STORAGE_S3_DRIVER: 's3',
			STORAGE_GCS_DRIVER: 'gcs',
		});

		expect(result.drivers.sort()).toEqual(['gcs', 'local', 's3']);
	});

	test('trims location names and matches them case insensitively', () => {
		const result = collectStorage({
			STORAGE_LOCATIONS: 'local, Cloud',
			STORAGE_LOCAL_DRIVER: 'local',
			STORAGE_CLOUD_DRIVER: 's3',
		});

		expect(result.drivers.sort()).toEqual(['local', 's3']);
	});

	test('deduplicates drivers', () => {
		const result = collectStorage({
			STORAGE_LOCATIONS: 'a,b',
			STORAGE_A_DRIVER: 'local',
			STORAGE_B_DRIVER: 'local',
		});

		expect(result.drivers).toEqual(['local']);
	});

	test('ignores drivers of locations that are not configured', () => {
		const result = collectStorage({
			STORAGE_LOCATIONS: 'local',
			STORAGE_LOCAL_DRIVER: 'local',
			STORAGE_OLD_DRIVER: 's3',
		});

		expect(result.drivers).toEqual(['local']);
	});

	test('ignores locations without a driver', () => {
		const result = collectStorage({
			STORAGE_LOCATIONS: 'a',
			STORAGE_A_DRIVER: '',
		});

		expect(result.drivers).toEqual([]);
	});
});
