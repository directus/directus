import { createTestingPinia } from '@pinia/testing';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { nextTick } from 'vue';
import { createI18n } from 'vue-i18n';
import NotificationsGroup from './notifications-group.vue';
import { useNotificationsStore } from '@/stores/notifications';

vi.mock('@/api', () => ({ default: {} }));

const i18n = createI18n({
	legacy: false,
	locale: 'en-US',
	missingWarn: false,
	fallbackWarn: false,
	messages: { 'en-US': { dismiss: 'Dismiss', notifications: 'Notifications' } },
});

async function mountGroup() {
	mount(NotificationsGroup, {
		attachTo: document.body,
		global: {
			plugins: [i18n, createTestingPinia({ createSpy: vi.fn, stubActions: false })],
			stubs: ['v-icon', 'v-progress-circular'],
		},
	});

	return useNotificationsStore();
}

// Reka waits one more tick after `open` changes to look for a leave animation, so one `nextTick` is too few.
const leave = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
	document.body.innerHTML = '';
});

describe('onClose', () => {
	test('runs and removes the toast from the store when the user closes it', async () => {
		const store = await mountGroup();
		const onClose = vi.fn();

		store.add({ title: 'Auto save failed', persist: true, onClose });
		await nextTick();
		await nextTick();

		document.querySelector<HTMLButtonElement>('.v-toast .close')!.click();
		await leave();

		expect(onClose).toHaveBeenCalledTimes(1);
		expect(store.queue).toHaveLength(0);
	});

	test('runs when the timer ends', async () => {
		const store = await mountGroup();
		const onClose = vi.fn();

		store.add({ title: 'Item saved', onClose });
		await nextTick();
		await nextTick();

		await vi.advanceTimersByTimeAsync(5000);
		await leave();

		expect(onClose).toHaveBeenCalledTimes(1);
		expect(store.queue).toHaveLength(0);
	});

	test('does not run when the caller removes the toast', async () => {
		const store = await mountGroup();
		const onClose = vi.fn();

		const id = store.add({ title: 'Auto save failed', persist: true, onClose });
		await nextTick();
		await nextTick();

		store.remove(id, { immediate: true });
		await leave();

		expect(store.queue).toHaveLength(0);
		expect(onClose).not.toHaveBeenCalled();
	});
});
