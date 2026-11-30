import { INACTIVE_LICENSE_STATUS } from '@directus/constants';
import {
	activateLicense,
	applyLicenseResolution,
	type ApplyLicenseResolutionInput,
	type CountableEntitlementKey,
	generateLicensePendingResolution,
	type LicenseAddon,
	type LicensePendingResolution,
	type LicensePendingResolutionInput,
	readLicense,
	readLicenseAddons,
	type ReadLicenseOutput,
	updateLicense,
	updateLicenseAddon,
} from '@directus/license';
import { readCollections, readFlows, readUsers, updateCollectionsBatch, updateFlows, updateUsers } from '@directus/sdk';
import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { DEFAULT_AUTH_DRIVER } from '@/constants';
import { i18n } from '@/lang';
import type {
	LicenseResolvedKey,
	LicenseResolvedOutput,
	LicenseResolvedUser,
	LicenseRestoreInput,
} from '@/modules/settings/routes/license/types';
import sdk from '@/sdk';
import { useCollectionsStore } from '@/stores/collections';
import { useFlowsStore } from '@/stores/flows';
import { useUserStore } from '@/stores/user';
import { formatTimeframe } from '@/utils/format-timeframe';
import { localizedFormat } from '@/utils/localized-format';

export const GRACE_DANGER_THRESHOLD_DAYS = 3;

const WARNING_REASONS = ['invalid_key', 'activation_limit', 'binding_mismatch', 'unavailable'] as const;

export type LicenseWarning = {
	reason: (typeof WARNING_REASONS)[number] | 'generic';
	severity: 'warning' | 'danger';
	daysRemaining: number;
};

export type LicenseBoundary = {
	type: 'renewal' | 'expiration';
	timestamp: number;
};

type LicenseLimit = {
	remaining: number | null;
	hasRemaining: boolean;
};

type ResolvedUser = LicenseResolvedUser & { provider: string | null };

type ResolvedCandidates = {
	collections: { id: string }[];
	flows: { id: string; name: string }[];
	users: ResolvedUser[];
};

export type LicenseRestoreResult = { restored: LicenseRestoreInput; errors: unknown[] };

function daysUntil(date: Date): number {
	return Math.max(0, Math.ceil((date.getTime() - Date.now()) / (1000 * 60 * 60 * 24)));
}

export const useLicenseStore = defineStore('licenseStore', () => {
	const info = ref<ReadLicenseOutput | null>(null);
	const addons = ref<LicenseAddon[] | null>(null);
	const pendingResolution = ref<LicensePendingResolution[] | null>(null);
	const resolvedCandidates = ref<ResolvedCandidates | null>(null);
	const loading = ref(false);
	const loadingAddons = ref(false);
	const loadingPendingResolution = ref(false);
	const error = ref<unknown>(null);

	let refreshTimer: ReturnType<typeof setTimeout> | null = null;

	const aiTranslationsEnabled = computed(() => isEntitlementEnabled('ai_translations_enabled'));

	const resolvedItems = computed<LicenseResolvedOutput | null>(() => {
		const candidates = resolvedCandidates.value;
		if (!candidates) return null;

		const section = (key: CountableEntitlementKey) => ({
			limit: hardLimit(key),
			usage: info.value?.usage?.[key] ?? 0,
		});

		const sso = candidates.users.filter((user) => user.provider && user.provider !== DEFAULT_AUTH_DRIVER);
		const seats = candidates.users.filter((user) => !sso.includes(user));
		const output: LicenseResolvedOutput = {};

		if (candidates.collections.length > 0) {
			output.collections = { ...section('collections'), candidates: candidates.collections };
		}

		if (candidates.flows.length > 0) output.flows = { ...section('flows'), candidates: candidates.flows };
		if (seats.length > 0) output.seats = { ...section('seats'), candidates: seats };

		if (sso.length > 0) {
			output.sso_users = { entitled: isEntitlementEnabled('sso_enabled'), ...section('seats'), candidates: sso };
		}

		return output;
	});

	const resolvedCount = computed(() =>
		Object.values(resolvedItems.value ?? {}).reduce((total, section) => total + (section?.candidates.length ?? 0), 0),
	);

	const boundary = computed<LicenseBoundary | null>(() => {
		if (!info.value) return null;
		if (info.value.renews_at !== undefined) return { type: 'renewal', timestamp: info.value.renews_at };
		if (info.value.expires_at !== undefined) return { type: 'expiration', timestamp: info.value.expires_at };
		return null;
	});

	/** Effective limit (`limit + addon + overage`), `-1` when unlimited */
	function hardLimit(key: CountableEntitlementKey): number {
		const ent = info.value?.entitlements[key];
		if (!ent || ent.limit == null) return 0;
		if (ent.limit === -1 || ent.overage === -1 || ent.addon === -1) return -1;
		return ent.limit + (ent.addon ?? 0) + (ent.overage ?? 0);
	}

	function getLimit(key: CountableEntitlementKey): LicenseLimit {
		if (!info.value) return { remaining: null, hasRemaining: loading.value };
		const ent = info.value.entitlements[key];
		if (!ent || ent.limit == null) return { remaining: null, hasRemaining: false };

		const effective = hardLimit(key);
		if (effective === -1) return { remaining: null, hasRemaining: true };

		const remaining = effective - (info.value.usage?.[key] ?? 0);

		return { remaining, hasRemaining: remaining > 0 };
	}

	const limits = computed<Record<CountableEntitlementKey, LicenseLimit>>(() => ({
		seats: getLimit('seats'),
		collections: getLimit('collections'),
		flows: getLimit('flows'),
	}));

	const isLocked = computed(() => info.value?.status === 'locked');

	const isCoreGrace = computed(() => info.value?.status === 'grace' && !isLicensed.value);

	const isCore = computed(() => info.value?.source === null);

	const downgradeReason = computed(() => (isCore.value ? (info.value?.invalid_reason ?? null) : null));
	const warningReason = computed(() => (isCore.value ? null : (info.value?.invalid_reason ?? null)));

	const customPermissionRulesEnabled = computed(() => isEntitlementEnabled('custom_permission_rules_enabled'));

	const customLLMEnabled = computed(() => isEntitlementEnabled('custom_llms_enabled'));

	const isLicensed = computed(() => {
		if (!info.value || info.value.source === null) return false;
		return info.value.status === 'active' || info.value.status === 'grace';
	});

	const revisionHistoryTimeframe = computed(() => {
		const limit = info.value?.entitlements?.revision_historical_timeframe?.limit;
		return limit && limit > 0 ? formatTimeframe(limit) : null;
	});

	const activityHistoryTimeframe = computed(() => {
		const limit = info.value?.entitlements?.activity_historical_timeframe?.limit;
		return limit && limit > 0 ? formatTimeframe(limit) : null;
	});

	const isTeamPlan = computed(() => info.value?.name.toLowerCase() === 'team');

	const graceDeadline = computed<Date | null>(() => {
		if (!info.value || info.value.status !== 'grace') return null;
		if (info.value.expires_at == null || !info.value.grace_period) return null;
		if (isTeamPlan.value && info.value.renews_at != null) return null;
		return new Date((info.value.expires_at + info.value.grace_period) * 1000);
	});

	const tokenExpiresAt = computed<Date | null>(() => {
		const expiresAt = info.value?.token_expires_at;
		if (expiresAt == null) return null;
		return new Date(expiresAt * 1000);
	});

	const formattedGraceDeadline = computed(() =>
		graceDeadline.value ? localizedFormat(graceDeadline.value, String(i18n.global.t('date-fns_date_short'))) : '',
	);

	const gracePeriodDaysRemaining = computed<number | null>(() =>
		graceDeadline.value ? daysUntil(graceDeadline.value) : null,
	);

	const licenseWarning = computed<LicenseWarning | null>(() => {
		if (warningReason.value === null || tokenExpiresAt.value === null) return null;

		const reason = (WARNING_REASONS as readonly string[]).includes(warningReason.value)
			? (warningReason.value as LicenseWarning['reason'])
			: 'generic';

		return {
			reason,
			// The licensing service being unreachable is usually transient
			severity: reason === 'unavailable' ? 'warning' : 'danger',
			daysRemaining: daysUntil(tokenExpiresAt.value),
		};
	});

	const hasPinnedNotice = computed(
		() =>
			!isLocked.value &&
			(licenseWarning.value !== null || gracePeriodDaysRemaining.value !== null || isCoreGrace.value),
	);

	function isEntitlementEnabled(key: string) {
		const ent = info.value?.entitlements[key];
		if (!ent) return false;
		return ent.override ?? ent.default;
	}

	function clearTimer() {
		if (refreshTimer) {
			clearTimeout(refreshTimer);
			refreshTimer = null;
		}
	}

	function scheduleNextRefresh() {
		clearTimer();

		if (!info.value || !boundary.value) return;

		const now = Math.floor(Date.now() / 1000);

		// For expirations, also schedule a refresh at the end of grace.
		const targets =
			boundary.value.type === 'expiration'
				? [boundary.value.timestamp, boundary.value.timestamp + info.value.grace_period]
				: [boundary.value.timestamp];

		const nextBoundary = targets.find((t) => t > now);
		if (nextBoundary === undefined) return;

		// Cap at 24h to avoid setTimeout precision issues with very long delays.
		const delayMs = Math.min((nextBoundary - now) * 1000 + 1000, 24 * 60 * 60 * 1000);

		refreshTimer = setTimeout(() => {
			void hydrate();
		}, delayMs);
	}

	async function hydrate() {
		// License endpoints are admin-only — skip silently for non-admin users.
		if (!useUserStore().isAdmin) return;

		loading.value = true;

		try {
			info.value = await sdk.request(readLicense());
			error.value = null;
			scheduleNextRefresh();
		} catch (err) {
			error.value = err;
		} finally {
			loading.value = false;
		}
	}

	async function hydrateAddons() {
		if (!useUserStore().isAdmin) return;

		if (!info.value || info.value.source === null || info.value.offline === true) {
			addons.value = null;
			return;
		}

		loadingAddons.value = true;

		try {
			addons.value = await sdk.request(readLicenseAddons());
		} finally {
			loadingAddons.value = false;
		}
	}

	async function hydratePendingResolution(opts: LicensePendingResolutionInput = {}) {
		if (!useUserStore().isAdmin) return;

		loadingPendingResolution.value = true;

		try {
			const result: LicensePendingResolution[] | void = await sdk.request(generateLicensePendingResolution(opts));
			pendingResolution.value = result ?? [];
		} finally {
			loadingPendingResolution.value = false;
		}
	}

	async function resolve(payload: ApplyLicenseResolutionInput) {
		await sdk.request(applyLicenseResolution(payload));
		pendingResolution.value = null;
		await hydrate();
		await hydrateResolvedItems();
	}

	/** Load the items that license resolution deactivated, found by their `inactive-license` status */
	async function hydrateResolvedItems() {
		if (!useUserStore().isAdmin) return;

		const filter = { status: { _eq: INACTIVE_LICENSE_STATUS } };

		const [users, flows, collections] = await Promise.all([
			sdk.request(
				readUsers({ filter, fields: ['id', 'first_name', 'last_name', 'email', 'avatar', 'provider'], limit: -1 }),
			),
			sdk.request(readFlows({ filter, fields: ['id', 'name'], limit: -1 })),
			sdk.request(readCollections()),
		]);

		resolvedCandidates.value = {
			users: users as ResolvedUser[],
			flows: flows as { id: string; name: string }[],
			collections: collections
				.filter((collection) => collection.meta?.status === INACTIVE_LICENSE_STATUS)
				.map((collection) => ({ id: collection.collection })),
		};
	}

	/** One request per item type, each checking its own limit, so a failed request leaves the others applied */
	async function restore(selection: LicenseRestoreInput): Promise<LicenseRestoreResult> {
		const restored: LicenseRestoreInput = {};
		const errors: unknown[] = [];

		async function run(keys: LicenseResolvedKey[], request: (ids: string[]) => Promise<unknown>) {
			const ids = keys.flatMap((key) => selection[key] ?? []);
			if (ids.length === 0) return;

			try {
				await request(ids);

				for (const key of keys) {
					if (selection[key]?.length) restored[key] = selection[key];
				}
			} catch (error) {
				errors.push(error);
			}
		}

		await run(['collections'], (ids) =>
			sdk.request(updateCollectionsBatch(ids.map((collection) => ({ collection, meta: { status: 'active' } })))),
		);

		await run(['flows'], (ids) => sdk.request(updateFlows(ids, { status: 'active' })));
		await run(['seats', 'sso_users'], (ids) => sdk.request(updateUsers(ids, { status: 'active' })));

		await Promise.all([
			hydrate(),
			hydrateResolvedItems(),
			restored.collections ? useCollectionsStore().hydrate() : undefined,
			restored.flows ? useFlowsStore().hydrate() : undefined,
		]);

		return { restored, errors };
	}

	async function activate(licenseKey: string) {
		await sdk.request(activateLicense({ license_key: licenseKey }));
		await hydrate();
	}

	async function update(licenseKey: string) {
		await sdk.request(updateLicense({ license_key: licenseKey }));
		await hydrate();
	}

	async function setAddonQuantity(addonId: string, quantity: number) {
		await sdk.request(updateLicenseAddon(addonId, { quantity }));
		await Promise.all([hydrate(), hydrateAddons()]);
	}

	async function dehydrate() {
		clearTimer();
		info.value = null;
		addons.value = null;
		pendingResolution.value = null;
		resolvedCandidates.value = null;
		error.value = null;
		loading.value = false;
		loadingAddons.value = false;
		loadingPendingResolution.value = false;
	}

	return {
		info,
		addons,
		pendingResolution,
		resolvedItems,
		resolvedCount,
		loading,
		loadingAddons,
		loadingPendingResolution,
		error,
		aiTranslationsEnabled,
		boundary,
		limits,
		isLocked,
		isCoreGrace,
		isCore,
		downgradeReason,
		warningReason,
		tokenExpiresAt,
		licenseWarning,
		hasPinnedNotice,
		customPermissionRulesEnabled,
		isLicensed,
		customLLMEnabled,
		revisionHistoryTimeframe,
		activityHistoryTimeframe,
		graceDeadline,
		formattedGraceDeadline,
		gracePeriodDaysRemaining,
		hydrate,
		hydrateAddons,
		hydratePendingResolution,
		hydrateResolvedItems,
		resolve,
		restore,
		activate,
		update,
		setAddonQuantity,
		dehydrate,
	};
});
