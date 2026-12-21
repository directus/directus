import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { useNotificationsStore } from './notifications';

vi.mock('@/api', () => ({ default: {} }));

beforeEach(() => {
	setActivePinia(createPinia());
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

		store.remove(toastId);
		store.remove(dialogId);

		expect(store.queue).toHaveLength(0);
		expect(store.dialogs).toHaveLength(1);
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
