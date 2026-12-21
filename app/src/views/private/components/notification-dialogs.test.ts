import { createTestingPinia } from '@pinia/testing';
import { flushPromises, mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import { createI18n } from 'vue-i18n';
import NotificationDialogs from './notification-dialogs.vue';
import { useNotificationsStore } from '@/stores/notifications';

vi.mock('@/api', () => ({ default: {} }));
vi.mock('vue-router', () => ({ useRoute: () => ({}) }));

const i18n = createI18n({
	legacy: false,
	locale: 'en-US',
	missingWarn: false,
	fallbackWarn: false,
	messages: { 'en-US': { dismiss: 'Dismiss' } },
});

const passThrough = { template: '<div><slot /></div>' };

function mountDialogs() {
	const wrapper = mount(NotificationDialogs, {
		global: {
			plugins: [i18n, createTestingPinia({ createSpy: vi.fn, stubActions: false })],
			stubs: {
				VDialog: passThrough,
				VCard: passThrough,
				VCardTitle: passThrough,
				VCardText: passThrough,
				VCardActions: passThrough,
				VError: true,
				VButton: { template: '<button><slot /></button>' },
			},
		},
	});

	return { wrapper, store: useNotificationsStore() };
}

test('shows a dialog and not a toast', async () => {
	const { wrapper, store } = mountDialogs();

	store.addDialog({ title: 'Flow import failed', text: 'The file is not JSON', type: 'error' });
	store.add({ title: 'Item saved' });
	await flushPromises();

	expect(wrapper.text()).toContain('Flow import failed');
	expect(wrapper.text()).toContain('The file is not JSON');
	expect(wrapper.text()).not.toContain('Item saved');
});

test('runs the dismiss action and then removes the dialog', async () => {
	const { wrapper, store } = mountDialogs();
	const dismissAction = vi.fn();

	store.addDialog({ title: 'Version gone', dismissText: 'Continue', dismissAction });
	await flushPromises();

	const button = wrapper.find('button');
	expect(button.text()).toBe('Continue');

	await button.trigger('click');
	await flushPromises();

	expect(dismissAction).toHaveBeenCalledTimes(1);
	expect(store.dialogs).toHaveLength(0);
});
