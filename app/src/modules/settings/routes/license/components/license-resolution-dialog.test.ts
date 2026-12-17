import { createTestingPinia } from '@pinia/testing';
import { flushPromises, mount } from '@vue/test-utils';
import { setActivePinia } from 'pinia';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import LicenseResolutionDialog from './license-resolution-dialog.vue';
import { mockedStore } from '@/__utils__/store';
import { i18n } from '@/lang';
import { useLicenseStore } from '@/stores/license';
import { useUserStore } from '@/stores/user';
import { unexpectedError } from '@/utils/unexpected-error';

vi.mock('vue-router', async (importOriginal) => ({
	...(await importOriginal<typeof import('vue-router')>()),
	useRouter: () => ({ push: vi.fn(), currentRoute: { value: { name: 'settings-license' } } }),
}));

vi.mock('@/utils/unexpected-error', () => ({ unexpectedError: vi.fn() }));

const global = {
	plugins: [i18n],
	stubs: {
		VDialog: {
			props: ['modelValue', 'persistent'],
			template: '<div class="v-dialog" :data-persistent="String(persistent)"><slot /></div>',
		},
		VCard: { template: '<div><slot /></div>' },
		VCardText: { template: '<div><slot /></div>' },
		VNotice: { template: '<div><slot /></div>' },
		VButton: {
			props: ['disabled', 'loading'],
			emits: ['click'],
			template: '<button :disabled="disabled" @click="$emit(\'click\')"><slot /></button>',
		},
		VCheckbox: true,
		ResolutionLimitSection: true,
		ResolutionSsoSection: true,
		ResolutionSsoAdminDialog: true,
		ResolutionUserItem: true,
		DrawerItem: true,
	},
};

const DAY = 24 * 60 * 60;

function setupStores() {
	setActivePinia(createTestingPinia({ createSpy: vi.fn }));

	const licenseStore = mockedStore(useLicenseStore());
	const userStore = mockedStore(useUserStore());

	userStore.isAdmin = true;

	licenseStore.info = {
		status: 'grace',
		source: null,
		name: 'Core',
		expires_at: Math.floor(Date.now() / 1000) - DAY,
		grace_period: 30 * DAY,
		entitlements: {},
	} as any;

	licenseStore.isCoreGrace = true;
	licenseStore.downgradeReason = null;

	licenseStore.pendingResolution = [
		{
			kind: 'limit',
			key: 'flows',
			limit: 1,
			usage: 2,
			candidates: [
				{ id: 'f1', name: 'A' },
				{ id: 'f2', name: 'B' },
			],
		},
	] as any;

	return { licenseStore, userStore };
}

function buttonTexts(wrapper: ReturnType<typeof mount>) {
	return wrapper.findAll('footer button').map((button) => button.text());
}

function findButton(wrapper: ReturnType<typeof mount>, text: string) {
	return wrapper.findAll('footer button').find((button) => button.text() === text)!;
}

describe('license-resolution-dialog', () => {
	beforeEach(() => {
		vi.mocked(unexpectedError).mockClear();
	});

	test('core grace shows the core grace title, cancel and submit', () => {
		setupStores();

		const wrapper = mount(LicenseResolutionDialog, { props: { modelValue: true }, global });

		expect(wrapper.find('.title-text').text()).toBe('Resolve Core Tier Limits');
		expect(buttonTexts(wrapper)).toEqual(['Cancel', 'Deactivate Selected Items']);
	});

	test('core grace dialog is not persistent', () => {
		setupStores();

		const wrapper = mount(LicenseResolutionDialog, { props: { modelValue: true }, global });

		expect(wrapper.find('.v-dialog').attributes('data-persistent')).toBe('false');
	});

	test('core grace cancel closes the dialog', async () => {
		setupStores();

		const wrapper = mount(LicenseResolutionDialog, { props: { modelValue: true }, global });

		await findButton(wrapper, 'Cancel').trigger('click');

		expect(wrapper.emitted('update:modelValue')).toEqual([[false]]);
	});

	test('core grace submit resolves and closes without confirm', async () => {
		const { licenseStore } = setupStores();

		licenseStore.resolve.mockImplementation(async () => {
			licenseStore.info = { ...licenseStore.info, status: 'active' } as any;
			licenseStore.isCoreGrace = false;
		});

		const wrapper = mount(LicenseResolutionDialog, { props: { modelValue: true }, global });

		wrapper.findComponent({ name: 'ResolutionLimitSection' }).vm.$emit('update:modelValue', new Set(['f1']));
		await flushPromises();

		await findButton(wrapper, 'Deactivate Selected Items').trigger('click');
		await flushPromises();

		expect(licenseStore.resolve).toHaveBeenCalledWith({ flows: ['f1'] });
		expect(wrapper.emitted('update:modelValue')).toEqual([[false]]);
		expect(wrapper.emitted('confirm')).toBeUndefined();
	});

	test('core grace submit failure keeps the dialog open', async () => {
		const { licenseStore } = setupStores();
		licenseStore.resolve.mockRejectedValueOnce(new Error('boom'));

		const wrapper = mount(LicenseResolutionDialog, { props: { modelValue: true }, global });

		wrapper.findComponent({ name: 'ResolutionLimitSection' }).vm.$emit('update:modelValue', new Set(['f1']));
		await flushPromises();

		await findButton(wrapper, 'Deactivate Selected Items').trigger('click');
		await flushPromises();

		expect(wrapper.emitted('update:modelValue')).toBeUndefined();
		expect(unexpectedError).toHaveBeenCalledTimes(1);
	});

	test('licensed grace still only acknowledges', () => {
		const { licenseStore } = setupStores();
		licenseStore.isCoreGrace = false;

		const wrapper = mount(LicenseResolutionDialog, { props: { modelValue: true }, global });

		expect(wrapper.find('.title-text').text()).toBe('Resolve License Limits');
		expect(buttonTexts(wrapper)).toEqual(['Acknowledge']);
		expect(wrapper.find('.v-dialog').attributes('data-persistent')).toBe('true');
	});
});
