<script setup lang="ts">
import { ToastProvider, ToastViewport } from 'reka-ui';
import { computed, toRefs } from 'vue';
import { useI18n } from 'vue-i18n';
import VToast from '@/components/v-toast/v-toast.vue';
import { useNotificationsStore } from '@/stores/notifications';
import type { ToastNotification } from '@/types/notifications';

const notificationsStore = useNotificationsStore();
const queue = toRefs(notificationsStore).queue;

const overlayIsActive = computed(() => notificationsStore.overlayIsActive);
const { t } = useI18n();

function onClosed(notification: ToastNotification) {
	// The toast also unmounts when the caller removes it from the store, and that is not a close.
	if (!queue.value.some(({ id }) => id === notification.id)) return;

	notificationsStore.remove(notification.id, { immediate: true });
	notification.onClose?.();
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
				:actions="notification.actions"
				:duration="notification.persist ? Infinity : undefined"
				:loading="notification.loading"
				:progress="notification.progress"
				:closeable="notification.closeable"
				@closed="onClosed(notification)"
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
