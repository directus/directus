import { createTestingPinia } from '@pinia/testing';
import { flushPromises, mount } from '@vue/test-utils';
import { setActivePinia } from 'pinia';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import License from './license.vue';
import { mockedStore } from '@/__utils__/store';
import { i18n } from '@/lang';
import { useLicenseStore } from '@/stores/license';
import { useUserStore } from '@/stores/user';
import { unexpectedError } from '@/utils/unexpected-error';

vi.mock('@/utils/unexpected-error', () => ({ unexpectedError: vi.fn() }));

const global = {
	plugins: [i18n],
	directives: { tooltip: {} },
	stubs: {
		PrivateView: { template: '<div><slot /></div>' },
		LicenseSection: {
			props: ['title'],
			template: '<section class="license-section" :data-title="title"><slot /></section>',
		},
		LicenseResolutionDialog: {
			props: ['modelValue'],
			template: '<div class="resolution-dialog" :data-open="String(modelValue)" />',
		},
		VButton: {
			props: ['disabled', 'loading'],
			emits: ['click'],
			template:
				'<button :disabled="disabled" :data-loading="String(!!loading)" @click="$emit(\'click\')"><slot /></button>',
		},
		SettingsNavigation: true,
		LicenseAddonItem: true,
		LicenseEntitlementItem: true,
		LicenseRestoreDialog: true,
		StatusNotice: true,
		SystemLicenseKey: true,
		VChip: true,
		VDialog: true,
		VDivider: true,
		VDrawer: true,
		VList: true,
		VNotice: true,
		VProgressCircular: true,
	},
};

const FLOWS_OVER_LIMIT = [{ kind: 'limit', key: 'flows', limit: 1, usage: 2, candidates: [] }];

function setupStores() {
	setActivePinia(createTestingPinia({ createSpy: vi.fn }));

	const licenseStore = mockedStore(useLicenseStore());
	const userStore = mockedStore(useUserStore());

	userStore.isAdmin = true;

	licenseStore.info = {
		status: 'grace',
		source: null,
		name: 'Core',
		usage: { seats: 0, collections: 0, flows: 2 },
		entitlements: {},
		editable: true,
	} as any;

	licenseStore.isCoreGrace = true;
	licenseStore.resolvedCount = 0;
	licenseStore.hydrate.mockResolvedValue();
	licenseStore.hydrateResolvedItems.mockResolvedValue();

	return { licenseStore, userStore };
}

function resolveSection(wrapper: ReturnType<typeof mount>) {
	return wrapper.find('.license-section[data-title="Usage Over Core Tier Limits"]');
}

async function mountPage() {
	const wrapper = mount(License, { global });
	await flushPromises();
	return wrapper;
}

describe('settings license page', () => {
	beforeEach(() => {
		vi.mocked(unexpectedError).mockClear();
	});

	test('shows the resolve violations section in core grace', async () => {
		setupStores();

		const wrapper = await mountPage();

		expect(resolveSection(wrapper).exists()).toBe(true);
		expect(resolveSection(wrapper).find('button').text()).toBe('Resolve Violations');
	});

	test('hides the resolve violations section outside core grace', async () => {
		const { licenseStore } = setupStores();
		licenseStore.isCoreGrace = false;
		licenseStore.info = { ...licenseStore.info, source: 'key' } as any;

		const wrapper = await mountPage();

		expect(resolveSection(wrapper).exists()).toBe(false);
	});

	test('loads pending resolution against Core limits and opens the dialog', async () => {
		const { licenseStore } = setupStores();

		licenseStore.hydratePendingResolution.mockImplementation(async () => {
			licenseStore.pendingResolution = FLOWS_OVER_LIMIT as any;
		});

		const wrapper = await mountPage();

		await resolveSection(wrapper).find('button').trigger('click');
		await flushPromises();

		expect(licenseStore.hydratePendingResolution).toHaveBeenCalledWith({ license_key: null });
		expect(wrapper.find('.resolution-dialog').attributes('data-open')).toBe('true');
	});

	test('reloads the license instead of opening an empty dialog', async () => {
		const { licenseStore } = setupStores();

		licenseStore.hydratePendingResolution.mockImplementation(async () => {
			licenseStore.pendingResolution = [] as any;
		});

		const wrapper = await mountPage();
		licenseStore.hydrate.mockClear();

		await resolveSection(wrapper).find('button').trigger('click');
		await flushPromises();

		expect(licenseStore.hydrate).toHaveBeenCalledTimes(1);
		expect(wrapper.find('.resolution-dialog').attributes('data-open')).toBe('false');
	});

	test('reports a pending resolution error and keeps the dialog closed', async () => {
		const { licenseStore } = setupStores();
		licenseStore.hydratePendingResolution.mockRejectedValueOnce(new Error('boom'));

		const wrapper = await mountPage();

		await resolveSection(wrapper).find('button').trigger('click');
		await flushPromises();

		expect(unexpectedError).toHaveBeenCalledTimes(1);
		expect(wrapper.find('.resolution-dialog').attributes('data-open')).toBe('false');
		expect(resolveSection(wrapper).find('button').attributes('data-loading')).toBe('false');
	});
});
