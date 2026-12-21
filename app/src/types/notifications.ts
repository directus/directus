import type { ToastActionItem, ToastType } from '@/components/v-toast/types';

interface NotificationMeta {
	readonly id: string;
	readonly timestamp: number;
}

export interface ToastNotificationRaw {
	title: string;
	text?: string;
	type?: ToastType;
	code?: string;
	/** Keeps the toast open until the user closes it */
	persist?: boolean;
	icon?: string | null;
	/** `false` keeps the toast open until the caller removes it */
	closeable?: boolean;
	progress?: number;
	loading?: boolean;
	actions?: ToastActionItem[];
	/** Runs when a toast closes by the user, an action or its timer. Does not run on `remove()`. */
	onClose?: () => void;
}

export interface DialogNotificationRaw {
	title: string;
	text?: string;
	type?: 'info' | 'success' | 'warning' | 'error';
	code?: string;
	error?: Error;
	dismissText?: string;
	/** Runs when the user confirms the dialog, before it closes */
	dismissAction?: () => void | Promise<void>;
}

export type ToastNotification = ToastNotificationRaw & NotificationMeta;
export type DialogNotification = DialogNotificationRaw & NotificationMeta;
