<script setup lang="ts">
import { ToastProvider, ToastViewport } from 'reka-ui';
import { computed, toRefs } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ToastActionItem } from '@/components/v-toast/types';
import VToast from '@/components/v-toast/v-toast.vue';
import { useNotificationsStore } from '@/stores/notifications';
import type { Snackbar } from '@/types/notifications';

const notificationsStore = useNotificationsStore();
const queue = toRefs(notificationsStore).queue;

const overlayIsActive = computed(() => notificationsStore.overlayIsActive);
const { t } = useI18n();

function getActions(notification: Snackbar): ToastActionItem[] | undefined {
	if (notification.actions) return notification.actions;

	if (notification.showReload) {
		return [{ label: t('reload_page'), handler: () => window.location.reload() }];
	}

	if (notification.dismissAction) {
		return [{ label: notification.dismissText ?? t('dismiss'), handler: notification.dismissAction }];
	}

	return undefined;
}
</script>

<template>
	<div class="notifications-group" :class="{ overlay: overlayIsActive }">
		<slot />

		<ToastProvider :label="t('notifications')">
			<VToast
				v-for="notification in queue"
				:key="notification.id"
				:title="notification.title"
				:description="notification.text"
				:type="notification.type"
				:icon="notification.icon"
				:actions="getActions(notification)"
				:duration="notification.persist ? Infinity : undefined"
				:loading="notification.loading"
				:progress="notification.progress"
				:closeable="notification.closeable"
				@closed="notificationsStore.remove(notification.id)"
			/>

			<ToastViewport as-child :label="`${t('notifications')} ({hotkey})`">
				<ol class="toasts" />
			</ToastViewport>
		</ToastProvider>
	</div>
</template>

<style lang="scss" scoped>
.notifications-group {
	position: absolute;
	inset-block-end: 0.875rem;
	inset-inline-end: 0.875rem;
	z-index: 50;
	display: flex;
	flex-direction: column;
	align-items: end;
	max-inline-size: calc(100% - 1.75rem);

	&.overlay {
		z-index: 700;
		position: fixed;
	}
}

.toasts {
	display: flex;
	flex-direction: column;
	gap: 0.5rem;
	align-items: end;
	max-inline-size: 100%;
	outline: none;
}
</style>
