import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { MIN_TOAST_TIME, useNotificationsStore } from './notifications';

vi.mock('@/api', () => ({ default: {} }));

beforeEach(() => {
	vi.useFakeTimers();
	setActivePinia(createPinia());
});

afterEach(() => {
	vi.useRealTimers();
});

describe('toasts', () => {
	test('add puts the toast in the queue only', () => {
		const store = useNotificationsStore();

		const id = store.add({ title: 'Item saved' });

		expect(store.queue).toMatchObject([{ id, title: 'Item saved' }]);
		expect(store.dialogs).toHaveLength(0);
	});

	test('update changes the toast with the given id', () => {
		const store = useNotificationsStore();
		const id = store.add({ title: 'Upload', progress: 10 });
		store.add({ title: 'Other' });

		store.update(id, { progress: 50 });

		expect(store.queue).toMatchObject([{ id, title: 'Upload', progress: 50 }, { title: 'Other' }]);
	});

	test('remove does not remove a dialog', () => {
		const store = useNotificationsStore();
		const toastId = store.add({ title: 'Item saved' });
		const dialogId = store.addDialog({ title: 'Error' });

		store.remove(toastId, { immediate: true });
		store.remove(dialogId, { immediate: true });

		expect(store.queue).toHaveLength(0);
		expect(store.dialogs).toHaveLength(1);
	});

	test('remove keeps a new toast until the minimum time is over', () => {
		const store = useNotificationsStore();
		const id = store.add({ title: 'Uploading files' });

		store.remove(id);
		vi.advanceTimersByTime(MIN_TOAST_TIME - 1);

		expect(store.queue).toHaveLength(1);

		vi.advanceTimersByTime(1);

		expect(store.queue).toHaveLength(0);
	});

	test('remove takes away at once a toast that is older than the minimum time', () => {
		const store = useNotificationsStore();
		const id = store.add({ title: 'Uploading files' });
		vi.advanceTimersByTime(MIN_TOAST_TIME);

		store.remove(id);

		expect(store.queue).toHaveLength(0);
	});

	test('remove with immediate ignores the minimum time', () => {
		const store = useNotificationsStore();
		const id = store.add({ title: 'Drop to upload' });

		store.remove(id, { immediate: true });

		expect(store.queue).toHaveLength(0);
	});
});

describe('dialogs', () => {
	test('addDialog puts the dialog in the dialogs only', () => {
		const store = useNotificationsStore();

		const id = store.addDialog({ title: 'Error', type: 'error' });

		expect(store.dialogs).toMatchObject([{ id, title: 'Error', type: 'error' }]);
		expect(store.queue).toHaveLength(0);
	});

	test('removeDialog does not remove a toast', () => {
		const store = useNotificationsStore();
		const toastId = store.add({ title: 'Item saved' });
		const dialogId = store.addDialog({ title: 'Error' });

		store.removeDialog(dialogId);
		store.removeDialog(toastId);

		expect(store.dialogs).toHaveLength(0);
		expect(store.queue).toHaveLength(1);
	});
});
