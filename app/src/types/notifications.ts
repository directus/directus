import { ToastActionItem } from "@/components/v-toast/types";

export interface SnackbarRaw {
	id?: string;
	persist?: boolean;
	title: string;
	text?: string;
	type?: 'info' | 'success' | 'warning' | 'error';
	code?: string;
	icon?: string | null;
	closeable?: boolean;
	showReload?: boolean;
	progress?: number;
	loading?: boolean;
	dialog?: boolean;
	error?: Error;
	alwaysShowText?: boolean;
	dismissIcon?: string;
	dismissText?: string;
	dismissAction?: () => void | Promise<void>;
	actions?: ToastActionItem[];
}

export interface Snackbar extends SnackbarRaw {
	readonly id: string;
	readonly timestamp: number;
}
