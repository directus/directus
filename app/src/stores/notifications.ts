import { Notification } from '@directus/types';
import { nanoid } from 'nanoid';
import { defineStore } from 'pinia';
import { useUserStore } from './user';
import api from '@/api';
import type {
	DialogNotification,
	DialogNotificationRaw,
	ToastNotification,
	ToastNotificationRaw,
} from '@/types/notifications';

export const useNotificationsStore = defineStore({
	id: 'notificationsStore',
	state: () => ({
		dialogs: [] as DialogNotification[],
		queue: [] as ToastNotification[],
		notifications: [] as Notification[],
		unread: 0,
		overlayIsActive: false,
	}),
	actions: {
		async hydrate() {
			const userStore = useUserStore();

			if (userStore.currentUser && !('share' in userStore.currentUser)) {
				await this.refreshUnreadCount();
			}
		},
		async refreshUnreadCount() {
			const userStore = useUserStore();

			if (!userStore.currentUser || !('id' in userStore.currentUser)) return;

			const countResponse = await api.get('/notifications', {
				params: {
					filter: {
						_and: [
							{
								recipient: {
									_eq: userStore.currentUser.id,
								},
							},
							{
								status: {
									_eq: 'inbox',
								},
							},
						],
					},
					aggregate: {
						count: 'id',
					},
				},
			});

			this.unread = countResponse.data.data[0].count.id;
		},
		setUnreadCount(count: number) {
			this.unread = count < 0 ? 0 : count;
		},
		setOverlayIsActive(active: boolean) {
			this.overlayIsActive = active;
		},
		add(toast: ToastNotificationRaw) {
			const id = nanoid();
			this.queue = [...this.queue, { ...toast, id, timestamp: Date.now() }];
			return id;
		},
		remove(id: string) {
			this.queue = this.queue.filter((toast) => toast.id !== id);
		},
		addDialog(dialog: DialogNotificationRaw) {
			const id = nanoid();
			this.dialogs = [...this.dialogs, { ...dialog, id, timestamp: Date.now() }];
			return id;
		},
		removeDialog(id: string) {
			this.dialogs = this.dialogs.filter((dialog) => dialog.id !== id);
		},
		update(id: string, updates: Partial<ToastNotificationRaw>) {
			this.queue = this.queue.map((toast) => (toast.id === id ? { ...toast, ...updates } : toast));
		},
	},
});
