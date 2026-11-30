import type { ReadLicenseOutput } from '@directus/license';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, type MockInstance, test, vi } from 'vitest';
import { useLicenseStore } from './license';
import { i18n } from '@/lang';
import sdk from '@/sdk';
import { useCollectionsStore } from '@/stores/collections';
import { useFlowsStore } from '@/stores/flows';
import { useUserStore } from '@/stores/user';
import { localizedFormat } from '@/utils/localized-format';

vi.mock('@/sdk', () => ({ default: { request: vi.fn() } }));

const entitlements: ReadLicenseOutput['entitlements'] = {
	seats: { limit: 10 },
	collections: { limit: 5, addon: 2 },
	flows: { limit: -1 },
	activity_historical_timeframe: { limit: 30 },
	revision_historical_timeframe: { limit: 30 },
	sso_enabled: { default: false },
	offline_enabled: { default: false },
	telemetry_required: { default: true },
	display_powered_by: 'DIRECTUS',
	custom_llms_enabled: { default: false },
	custom_permission_rules_enabled: { default: false },
	production_enabled: { default: true },
	ai_translations_enabled: { default: false },
};

function createLicenseInfo(overrides: Partial<ReadLicenseOutput> = {}): ReadLicenseOutput {
	return {
		status: 'active',
		editable: true,
		source: 'settings',
		name: 'Team',
		renews_at: 1_800_000_000,
		offline: false,
		grace_period: 0,
		invalid_reason: null,
		entitlements,
		usage: {
			seats: 8,
			collections: 7,
			flows: 100,
		},
		...overrides,
	};
}

// Unix timestamp used as a fixed "now" across grace period tests (2025-01-01T00:00:00Z)
const FIXED_NOW_SEC = 1_735_689_600;

beforeEach(() => {
	setActivePinia(createPinia());
});

describe('graceDeadline', () => {
	test('returns null when status is not grace', () => {
		const licenseStore = useLicenseStore();
		licenseStore.info = createLicenseInfo({ status: 'active', expires_at: FIXED_NOW_SEC, grace_period: 86400 });
		expect(licenseStore.graceDeadline).toBeNull();
	});

	test('returns null when grace_period is falsy', () => {
		const licenseStore = useLicenseStore();
		licenseStore.info = createLicenseInfo({ status: 'grace', expires_at: FIXED_NOW_SEC, grace_period: 0, name: 'Pro' });
		expect(licenseStore.graceDeadline).toBeNull();
	});

	test('returns null for team plan with renews_at set', () => {
		const licenseStore = useLicenseStore();

		licenseStore.info = createLicenseInfo({
			status: 'grace',
			name: 'Team',
			expires_at: FIXED_NOW_SEC,
			grace_period: 86400,
			renews_at: FIXED_NOW_SEC + 86400,
		});

		expect(licenseStore.graceDeadline).toBeNull();
	});

	test('returns deadline date for non-team plan in grace', () => {
		const licenseStore = useLicenseStore();

		licenseStore.info = createLicenseInfo({
			status: 'grace',
			name: 'Pro',
			expires_at: FIXED_NOW_SEC,
			grace_period: 86400,
			renews_at: undefined,
		});

		expect(licenseStore.graceDeadline).toEqual(new Date((FIXED_NOW_SEC + 86400) * 1000));
	});

	test('returns deadline for team plan without renews_at', () => {
		const licenseStore = useLicenseStore();

		licenseStore.info = createLicenseInfo({
			status: 'grace',
			name: 'Team',
			expires_at: FIXED_NOW_SEC,
			grace_period: 86400,
			renews_at: undefined,
		});

		expect(licenseStore.graceDeadline).toEqual(new Date((FIXED_NOW_SEC + 86400) * 1000));
	});
});

describe('formattedGraceDeadline', () => {
	test('returns empty string when graceDeadline is null', () => {
		const licenseStore = useLicenseStore();
		licenseStore.info = createLicenseInfo({ status: 'active' });
		expect(licenseStore.formattedGraceDeadline).toBe('');
	});

	test('returns a formatted date string when graceDeadline is set', () => {
		const licenseStore = useLicenseStore();
		const deadline = new Date((FIXED_NOW_SEC + 86400) * 1000);

		licenseStore.info = createLicenseInfo({
			status: 'grace',
			name: 'Pro',
			expires_at: FIXED_NOW_SEC,
			grace_period: 86400,
			renews_at: undefined,
		});

		expect(licenseStore.formattedGraceDeadline).toBe(
			localizedFormat(deadline, String(i18n.global.t('date-fns_date_short'))),
		);
	});
});

describe('gracePeriodDaysRemaining', () => {
	beforeEach(() => {
		vi.spyOn(Date, 'now').mockReturnValue(FIXED_NOW_SEC * 1000);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('returns null when graceDeadline is null', () => {
		const licenseStore = useLicenseStore();
		licenseStore.info = createLicenseInfo({ status: 'active' });
		expect(licenseStore.gracePeriodDaysRemaining).toBeNull();
	});

	test('returns days remaining until deadline', () => {
		const licenseStore = useLicenseStore();

		licenseStore.info = createLicenseInfo({
			status: 'grace',
			name: 'Pro',
			expires_at: FIXED_NOW_SEC,
			grace_period: 3 * 86400,
			renews_at: undefined,
		});

		expect(licenseStore.gracePeriodDaysRemaining).toBe(3);
	});

	test('returns 0 when deadline has passed', () => {
		const licenseStore = useLicenseStore();

		licenseStore.info = createLicenseInfo({
			status: 'grace',
			name: 'Pro',
			expires_at: FIXED_NOW_SEC - 10 * 86400,
			grace_period: 5 * 86400,
			renews_at: undefined,
		});

		expect(licenseStore.gracePeriodDaysRemaining).toBe(0);
	});
});

describe('limits', () => {
	test('groups countable entitlement capacity by key', () => {
		const licenseStore = useLicenseStore();
		licenseStore.info = createLicenseInfo();

		expect(licenseStore.limits.seats).toEqual({
			remaining: 2,
			hasRemaining: true,
		});

		expect(licenseStore.limits.collections).toEqual({
			remaining: 0,
			hasRemaining: false,
		});

		expect(licenseStore.limits.flows).toEqual({
			remaining: null,
			hasRemaining: true,
		});
	});

	test('does not treat missing license info as unlimited capacity', () => {
		const licenseStore = useLicenseStore();

		expect(licenseStore.limits.seats).toEqual({
			remaining: null,
			hasRemaining: false,
		});
	});

	test('treats loading license info as available capacity', () => {
		const licenseStore = useLicenseStore();
		licenseStore.loading = true;

		expect(licenseStore.limits.flows).toEqual({
			remaining: null,
			hasRemaining: true,
		});
	});
});

describe('history timeframes', () => {
	test('returns a formatted timeframe for a positive limit', () => {
		const licenseStore = useLicenseStore();
		licenseStore.info = createLicenseInfo();

		expect(licenseStore.revisionHistoryTimeframe).not.toBeNull();
		expect(licenseStore.activityHistoryTimeframe).not.toBeNull();
	});

	test('returns null when the limit is -1 (unlimited)', () => {
		const licenseStore = useLicenseStore();

		licenseStore.info = createLicenseInfo({
			entitlements: {
				...entitlements,
				revision_historical_timeframe: { limit: -1 },
				activity_historical_timeframe: { limit: -1 },
			},
		});

		expect(licenseStore.revisionHistoryTimeframe).toBeNull();
		expect(licenseStore.activityHistoryTimeframe).toBeNull();
	});

	test('returns null when the entitlement is missing', () => {
		const licenseStore = useLicenseStore();

		const { revision_historical_timeframe: _r, activity_historical_timeframe: _a, ...rest } = entitlements;

		licenseStore.info = createLicenseInfo({ entitlements: rest as typeof entitlements });

		expect(licenseStore.revisionHistoryTimeframe).toBeNull();
		expect(licenseStore.activityHistoryTimeframe).toBeNull();
	});
});

describe('invalid reason', () => {
	test('reports a downgrade reason once running on core', () => {
		const licenseStore = useLicenseStore();

		licenseStore.info = createLicenseInfo({ source: null, invalid_reason: 'expired' });

		expect(licenseStore.downgradeReason).toBe('expired');
		expect(licenseStore.warningReason).toBeNull();
	});

	test('reports a warning reason while the license is still applied', () => {
		const licenseStore = useLicenseStore();

		licenseStore.info = createLicenseInfo({ source: 'settings', invalid_reason: 'binding_mismatch' });

		expect(licenseStore.warningReason).toBe('binding_mismatch');
		expect(licenseStore.downgradeReason).toBeNull();
	});

	test('reports no reason without an invalid reason', () => {
		const licenseStore = useLicenseStore();

		licenseStore.info = createLicenseInfo({ source: null, invalid_reason: null });

		expect(licenseStore.downgradeReason).toBeNull();
		expect(licenseStore.warningReason).toBeNull();
	});
});

describe('tokenExpiresAt', () => {
	test('returns null without a token expiry', () => {
		const licenseStore = useLicenseStore();
		licenseStore.info = createLicenseInfo();
		expect(licenseStore.tokenExpiresAt).toBeNull();
	});

	test('returns the date the token expires', () => {
		const licenseStore = useLicenseStore();
		licenseStore.info = createLicenseInfo({ token_expires_at: FIXED_NOW_SEC });
		expect(licenseStore.tokenExpiresAt).toEqual(new Date(FIXED_NOW_SEC * 1000));
	});
});

describe('licenseWarning', () => {
	beforeEach(() => {
		vi.spyOn(Date, 'now').mockReturnValue(FIXED_NOW_SEC * 1000);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	test('returns null without a token expiry or on core', () => {
		const licenseStore = useLicenseStore();

		licenseStore.info = createLicenseInfo({ invalid_reason: 'binding_mismatch' });
		expect(licenseStore.licenseWarning).toBeNull();

		licenseStore.info = createLicenseInfo({ source: null, invalid_reason: 'expired', token_expires_at: FIXED_NOW_SEC });
		expect(licenseStore.licenseWarning).toBeNull();
	});

	test('falls back to a generic danger warning for other reasons', () => {
		const licenseStore = useLicenseStore();

		licenseStore.info = createLicenseInfo({
			invalid_reason: 'verification',
			token_expires_at: FIXED_NOW_SEC + 2.5 * 86400,
		});

		expect(licenseStore.licenseWarning).toEqual({ reason: 'generic', severity: 'danger', daysRemaining: 3 });
	});

	test('treats an unreachable licensing service as a warning', () => {
		const licenseStore = useLicenseStore();

		licenseStore.info = createLicenseInfo({ invalid_reason: 'unavailable', token_expires_at: FIXED_NOW_SEC + 86400 });

		expect(licenseStore.licenseWarning).toEqual({ reason: 'unavailable', severity: 'warning', daysRemaining: 1 });
	});
});

describe('hasPinnedNotice', () => {
	test('is true for a warning, grace or core grace, unless locked', () => {
		const licenseStore = useLicenseStore();

		licenseStore.info = createLicenseInfo();
		expect(licenseStore.hasPinnedNotice).toBe(false);

		licenseStore.info = createLicenseInfo({ invalid_reason: 'binding_mismatch', token_expires_at: FIXED_NOW_SEC });
		expect(licenseStore.hasPinnedNotice).toBe(true);

		licenseStore.info = createLicenseInfo({ source: null, status: 'grace' });
		expect(licenseStore.hasPinnedNotice).toBe(true);

		licenseStore.info = createLicenseInfo({
			status: 'locked',
			invalid_reason: 'binding_mismatch',
			token_expires_at: FIXED_NOW_SEC,
		});

		expect(licenseStore.hasPinnedNotice).toBe(false);
	});
});

describe('resolved items', () => {
	const user = (id: string, provider = 'default') => ({
		id,
		first_name: null,
		last_name: null,
		avatar: null,
		email: null,
		provider,
	});

	function asAdmin(admin = true) {
		useUserStore().currentUser = { id: 'admin', admin_access: admin } as any;
	}

	function commands() {
		return vi.mocked(sdk.request).mock.calls.map(([command]) => (command as any)());
	}

	function mockCandidates({ users = [] as any[], flows = [] as any[], collections = [] as any[] } = {}) {
		vi.mocked(sdk.request).mockImplementation(async (command: any) => {
			const { path } = command();
			if (path === '/users') return users;
			if (path === '/flows') return flows;
			if (path === '/collections') return collections;
			return undefined;
		});
	}

	let collectionsHydrate: MockInstance;
	let flowsHydrate: MockInstance;

	beforeEach(() => {
		collectionsHydrate = vi.spyOn(useCollectionsStore(), 'hydrate').mockResolvedValue();
		flowsHydrate = vi.spyOn(useFlowsStore(), 'hydrate').mockResolvedValue();
	});

	afterEach(() => {
		vi.mocked(sdk.request).mockReset();
	});

	test('hydrateResolvedItems queries items with the inactive-license status', async () => {
		asAdmin();
		mockCandidates();

		await useLicenseStore().hydrateResolvedItems();

		const byPath = Object.fromEntries(commands().map((command) => [command.path, command]));

		expect(byPath['/users'].params).toMatchObject({ filter: { status: { _eq: 'inactive-license' } } });
		expect(byPath['/flows'].params).toMatchObject({ filter: { status: { _eq: 'inactive-license' } } });
		expect(byPath['/collections']).toBeDefined();
	});

	test('resolvedItems groups candidates and takes limits from the license', async () => {
		asAdmin();

		mockCandidates({
			users: [user('u1'), user('s1', 'github')],
			flows: [{ id: 'f1', name: 'a' }],
			collections: [
				{ collection: 'c1', meta: { status: 'inactive-license' } },
				{ collection: 'c2', meta: { status: 'inactive' } },
				{ collection: 'c3', meta: null },
			],
		});

		const store = useLicenseStore();
		store.info = createLicenseInfo();

		await store.hydrateResolvedItems();

		expect(store.resolvedItems).toEqual({
			collections: { limit: 7, usage: 7, candidates: [{ id: 'c1' }] },
			flows: { limit: -1, usage: 100, candidates: [{ id: 'f1', name: 'a' }] },
			seats: { limit: 10, usage: 8, candidates: [user('u1')] },
			sso_users: { entitled: false, limit: 10, usage: 8, candidates: [user('s1', 'github')] },
		});

		expect(store.resolvedCount).toBe(4);
	});

	test('restore sends one update per item type and re-hydrates', async () => {
		asAdmin();
		mockCandidates();

		const result = await useLicenseStore().restore({
			collections: ['c1'],
			flows: ['f1'],
			seats: ['u1'],
			sso_users: ['s1'],
		});

		const updates = commands().filter((command) => command.method === 'PATCH');

		expect(updates).toEqual([
			expect.objectContaining({
				path: '/collections',
				body: JSON.stringify([{ collection: 'c1', meta: { status: 'active' } }]),
			}),
			expect.objectContaining({
				path: '/flows',
				body: JSON.stringify({ keys: ['f1'], data: { status: 'active' } }),
			}),
			expect.objectContaining({
				path: '/users',
				body: JSON.stringify({ keys: ['u1', 's1'], data: { status: 'active' } }),
			}),
		]);

		expect(result).toEqual({
			restored: { collections: ['c1'], flows: ['f1'], seats: ['u1'], sso_users: ['s1'] },
			errors: [],
		});

		expect(collectionsHydrate).toHaveBeenCalledOnce();
		expect(flowsHydrate).toHaveBeenCalledOnce();
	});

	test('restore keeps the other item types when one update fails', async () => {
		asAdmin();
		const limitError = new Error('LIMIT_EXCEEDED');

		vi.mocked(sdk.request).mockImplementation(async (command: any) => {
			const { path, method } = command();
			if (path === '/flows' && method === 'PATCH') throw limitError;
			return [];
		});

		const result = await useLicenseStore().restore({ flows: ['f1'], seats: ['u1'] });

		expect(result).toEqual({ restored: { seats: ['u1'] }, errors: [limitError] });
		expect(flowsHydrate).not.toHaveBeenCalled();
	});

	test('restore skips item types with nothing selected', async () => {
		asAdmin();
		mockCandidates();

		await useLicenseStore().restore({ seats: ['u1'] });

		const updates = commands().filter((command) => command.method === 'PATCH');

		expect(updates.map((command) => command.path)).toEqual(['/users']);
		expect(collectionsHydrate).not.toHaveBeenCalled();
		expect(flowsHydrate).not.toHaveBeenCalled();
	});

	test('resolve re-hydrates resolved items', async () => {
		asAdmin();
		mockCandidates();

		await useLicenseStore().resolve({ flows: ['f1'] });

		expect(commands().map((command) => command.path)).toContain('/flows');
	});

	test('non-admins skip hydrateResolvedItems', async () => {
		asAdmin(false);

		await useLicenseStore().hydrateResolvedItems();

		expect(sdk.request).not.toHaveBeenCalled();
	});
});
