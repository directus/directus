import { useNotificationsStore } from '@/stores/notifications';
import type { ToastNotificationRaw } from '@/types/notifications';

let store: any;

export function notify(notification: ToastNotificationRaw): void {
	if (!store) store = useNotificationsStore();
	store.add(notification);
}
