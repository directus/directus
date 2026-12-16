import { createTestingPinia } from '@pinia/testing';
import { mount } from '@vue/test-utils';
import { setActivePinia } from 'pinia';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import LicenseResolutionPrompt from './license-resolution-prompt.vue';
import { mockedStore } from '@/__utils__/store';
import { useLicenseStore } from '@/stores/license';
import { useUserStore } from '@/stores/user';

const global = {
	stubs: {
		LicenseResolutionDialog: {
			name: 'LicenseResolutionDialog',
			props: ['modelValue'],
			emits: ['update:modelValue'],
			template: '<div class="resolution-dialog" :data-open="String(modelValue)" />',
		},
	},
};

function setupStores() {
	setActivePinia(createTestingPinia({ createSpy: vi.fn }));

	const licenseStore = mockedStore(useLicenseStore());
	const userStore = mockedStore(useUserStore());

	userStore.isAdmin = true;
	licenseStore.info = { status: 'grace', source: null, name: 'Core', invalid_reason: 'deactivated' } as any;
	licenseStore.downgradeReason = 'deactivated' as any;
	licenseStore.isLocked = false;
	licenseStore.isCoreGrace = true;
	licenseStore.pendingResolution = [] as any;

	return { licenseStore, userStore };
}

beforeEach(() => {
	document.cookie = 'license-resolution-acknowledged=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
});

describe('license-resolution-prompt', () => {
	test('a downgrade during core grace can be dismissed', async () => {
		setupStores();

		const wrapper = mount(LicenseResolutionPrompt, { global });

		expect(wrapper.find('.resolution-dialog').attributes('data-open')).toBe('true');

		wrapper.findComponent({ name: 'LicenseResolutionDialog' }).vm.$emit('update:modelValue', false);
		await wrapper.vm.$nextTick();

		expect(wrapper.find('.resolution-dialog').attributes('data-open')).toBe('false');
	});

	test('a dismissed core grace downgrade stays closed after a reload', async () => {
		setupStores();

		const first = mount(LicenseResolutionPrompt, { global });
		first.findComponent({ name: 'LicenseResolutionDialog' }).vm.$emit('update:modelValue', false);
		first.unmount();

		const second = mount(LicenseResolutionPrompt, { global });

		expect(second.find('.resolution-dialog').attributes('data-open')).toBe('false');
	});

	test('a downgrade outside core grace cannot be dismissed', async () => {
		const { licenseStore } = setupStores();
		licenseStore.isCoreGrace = false;
		licenseStore.info = { ...licenseStore.info, status: 'active' } as any;

		const wrapper = mount(LicenseResolutionPrompt, { global });

		wrapper.findComponent({ name: 'LicenseResolutionDialog' }).vm.$emit('update:modelValue', false);
		await wrapper.vm.$nextTick();

		expect(wrapper.find('.resolution-dialog').attributes('data-open')).toBe('true');
	});
});
