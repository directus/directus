import { describe, expect, test } from 'vitest';
import { collectRetention } from './retention.js';

const NINETY_DAYS = 90 * 24 * 60 * 60 * 1000;

// The env parses the retention durations into milliseconds, or false to disable them
const defaults = {
	RETENTION_ENABLED: false,
	ACTIVITY_RETENTION: NINETY_DAYS,
	REVISIONS_RETENTION: NINETY_DAYS,
	FLOW_LOGS_RETENTION: NINETY_DAYS,
};

describe('collectRetention', () => {
	test('returns the default durations in milliseconds', () => {
		expect(collectRetention({ ...defaults })).toEqual({
			enabled: false,
			activity: NINETY_DAYS,
			revisions: NINETY_DAYS,
			flow_logs: NINETY_DAYS,
		});
	});

	test('returns configured values', () => {
		expect(
			collectRetention({
				...defaults,
				RETENTION_ENABLED: true,
				ACTIVITY_RETENTION: 1_296_000_000,
				REVISIONS_RETENTION: 2_592_000_000,
				FLOW_LOGS_RETENTION: 604_800_000,
			}),
		).toEqual({
			enabled: true,
			activity: 1_296_000_000,
			revisions: 2_592_000_000,
			flow_logs: 604_800_000,
		});
	});

	test('returns null for retention that is disabled', () => {
		expect(collectRetention({ ...defaults, RETENTION_ENABLED: true, FLOW_LOGS_RETENTION: false }).flow_logs).toBeNull();
	});
});
