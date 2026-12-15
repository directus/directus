import { useEnv } from '@directus/env';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { getCache } from '../cache.js';
import { getEntitlementManager } from '../license/index.js';
import { track } from '../telemetry/index.js';
import { mockEnv } from '../test-utils/env.js';
import { scheduleSynchronizedJob } from '../utils/schedule.js';
import { jobCallback, default as telemetrySchedule } from './telemetry.js';

vi.mock('../telemetry/index.js');
vi.mock('../cache.js');

vi.mock('../license/index.js', () => ({
	getEntitlementManager: vi.fn().mockReturnValue({
		isEntitled: vi.fn().mockReturnValue(false),
	}),
}));

// This is required because logger uses global env which is imported before the tests run. Can be
// reduce to just mock the file when logger is also using useLogger everywhere @TODO
vi.mock('@directus/env', async () => {
	const { mockUseEnv } = await import('../test-utils/env.js');
	return mockUseEnv();
});

vi.mock('../utils/schedule.js');

let mockCache: ReturnType<typeof getCache>;

beforeEach(() => {
	mockCache = { lockCache: { get: vi.fn(), set: vi.fn() } } as unknown as ReturnType<typeof getCache>;

	vi.mocked(getCache).mockReturnValue(mockCache);
	vi.mocked(useEnv).mockReturnValue(mockEnv({ TELEMETRY: true }));
});

afterEach(() => {
	vi.clearAllMocks();
});

describe('telemetry', () => {
	test('Returns early when telemetry is disabled and not required by entitlement', async () => {
		vi.mocked(useEnv).mockReturnValue(mockEnv({ TELEMETRY: false }));

		const res = await telemetrySchedule();

		expect(res).toBe(false);
	});

	test('Continues when telemetry is disabled but required by entitlement', async () => {
		vi.mocked(useEnv).mockReturnValue(mockEnv({ TELEMETRY: false }));
		vi.mocked(getEntitlementManager).mockReturnValueOnce({ isEntitled: vi.fn().mockReturnValue(true) } as any);

		const res = await telemetrySchedule();

		expect(res).toBe(true);
		expect(scheduleSynchronizedJob).toHaveBeenCalledWith('telemetry', '0 */6 * * *', jobCallback);
	});

	test('Schedules synchronized job', async () => {
		await telemetrySchedule();

		expect(scheduleSynchronizedJob).toHaveBeenCalledWith('telemetry', '0 */6 * * *', jobCallback);
	});

	test('Sets lock and calls track without waiting if lock is not set yet', async () => {
		vi.mocked(mockCache.lockCache.get).mockResolvedValue(null as any);

		await telemetrySchedule();

		expect(mockCache.lockCache.set).toHaveBeenCalledWith('telemetry-lock', true, 30000);
		expect(track).toHaveBeenCalledWith({ wait: false, trigger: 'startup' });
	});

	test('Returns true on successful init', async () => {
		const res = await telemetrySchedule();

		expect(res).toBe(true);
	});
});

describe('jobCallback', () => {
	test('Calls track', () => {
		jobCallback();

		expect(track).toHaveBeenCalledWith({ trigger: 'scheduled' });
	});
});
