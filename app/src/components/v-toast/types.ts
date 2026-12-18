export type ToastType = 'info' | 'success' | 'warning' | 'error';

export interface ToastActionItem {
	label: string;
	handler: () => void | Promise<void>;
	/** Tells a screen reader user how to do the action without the toast */
	altText?: string;
}
