import { i18n } from '@/lang';
import { useNotificationsStore } from '@/stores/notifications';
import { extractErrorCode } from '@/utils/extract-error-code';

let store: ReturnType<typeof useNotificationsStore> | undefined;

export function unexpectedError(error: unknown, options?: { dismissAction?: () => void | Promise<void> }): void {
	if (!store) store = useNotificationsStore();

	const code = extractErrorCode(error);

	// eslint-disable-next-line no-console
	console.warn(error);

	store.addDialog({
		title: i18n.global.t(`errors.${code}`),
		type: 'error',
		code,
		error: error as Error,
		dismissAction: options?.dismissAction,
	});
}
