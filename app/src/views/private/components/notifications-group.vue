<script setup lang="ts">
import { computed, toRefs } from 'vue';
import { ToastProvider, ToastViewport } from 'reka-ui';
import { useNotificationsStore } from '@/stores/notifications';
import VToast from '@/components/v-toast/v-toast.vue';
import { useI18n } from 'vue-i18n';

const notificationsStore = useNotificationsStore();
const queue = toRefs(notificationsStore).queue;

const overlayIsActive = computed(() => notificationsStore.overlayIsActive);
const { t } = useI18n();
</script>

<template>
	<div class="notifications-group" :class="{ overlay: overlayIsActive }">
		<slot />

		<ToastProvider>
			<VToast
				v-for="notification in queue"
				:key="notification.id"
				:title="notification.title"
				:description="notification.text"
				:type="notification.type"
				:icon="notification.icon"
				:actions="notification.actions"
				:duration="notification.persist ? Infinity : undefined"
				@closed="notificationsStore.remove(notification.id)"
			/>

			<ToastViewport as-child>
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
