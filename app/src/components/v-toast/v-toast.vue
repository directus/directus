<script setup lang="ts">
import { ToastClose, ToastRoot, ToastTitle, ToastDescription, ToastAction } from 'reka-ui';
import type { ToastActionItem, ToastType } from './types';
import { useI18n } from 'vue-i18n';
import { computed } from 'vue';
import VIcon from '@/components/v-icon/v-icon.vue';

const props = withDefaults(
	defineProps<{
		title: string;
		description?: string;
		type?: ToastType;
		icon?: string | null;
		actions?: ToastActionItem[];
		/** Time in milliseconds before the toast closes. `Infinity` keeps it open. */
		duration?: number;
	}>(),
	{
		type: 'info',
	},
);

const emit = defineEmits<{
	(e: 'closed'): void;
}>();

const { t } = useI18n();
const defaultIcons: Record<ToastType, string> = {
	info: 'info',
	success: 'check_circle',
	warning: 'warning',
	error: 'error',
};

const iconName = computed(() => props.icon ?? defaultIcons[props.type]);
</script>

<template>
	<ToastRoot v-slot="{ remaining, duration: total }" as-child :duration="duration">
		<li class="v-toast" :class="type" @vue:unmounted="emit('closed')">
			<span v-if="Number.isFinite(total)" class="track">
				<span class="accent" :style="{ inlineSize: `${(remaining / total) * 100}%` }" />
			</span>

			<div class="content">
				<div class="header">
					<span class="icon">
						<VIcon :name="iconName" />
					</span>

					<div class="text">
						<ToastTitle class="title">{{ title }}</ToastTitle>
						<ToastDescription v-if="description" class="description">{{ description }}</ToastDescription>
					</div>
				</div>

				<div v-if="actions?.length" class="actions">
					<ToastAction
						v-for="action in actions"
						:key="action.label"
						class="action"
						:alt-text="action.altText ?? action.label"
						@click="action.handler"
					>
						{{ action.label }}
					</ToastAction>
				</div>
			</div>

			<ToastClose class="close" :aria-label="t('dismiss')">
				<VIcon name="close" small />
			</ToastClose>
		</li>
	</ToastRoot>
</template>

<style lang="scss" scoped>
.v-toast {
	--v-toast-accent: var(--theme--primary);

	position: relative;
	display: flex;
	gap: 0.625rem;
	align-items: center;
	inline-size: 17.5rem;
	max-inline-size: 100%;
	padding: calc(0.625rem + var(--theme--border-width));
	overflow: hidden;
	color: var(--theme--foreground);
	background-color: var(--theme--background);
	border-radius: 0.5rem;

	// The border is an inset shadow so that the time bar can paint over its top edge.
	box-shadow:
		inset 0 0 0 var(--theme--border-width) var(--theme--border-color),
		0 0.25rem 0.25rem 0.125rem rgb(0 0 0 / 0.03);

	&.success {
		--v-toast-accent: var(--theme--success);
	}

	&.warning {
		--v-toast-accent: var(--theme--warning);
	}

	&.error {
		--v-toast-accent: var(--theme--danger);
	}
}

.v-toast[data-state='open'] {
	animation: toast-enter 250ms var(--transition-in);
}

.v-toast[data-state='closed'] {
	animation: toast-leave 150ms var(--transition-out);
}

.v-toast[data-swipe='move'] {
	transform: translateX(var(--reka-toast-swipe-move-x));
}

.v-toast[data-swipe='cancel'] {
	transform: translateX(0);
	transition: transform 200ms var(--transition-out);
}

.v-toast[data-swipe='end'] {
	animation: toast-swipe-out 100ms var(--transition-out);
}

@keyframes toast-enter {
	from {
		transform: translateX(calc(100% + 1rem));
	}

	to {
		transform: translateX(0);
	}
}

@keyframes toast-leave {
	from {
		opacity: 1;
	}

	to {
		opacity: 0;
	}
}

@keyframes toast-swipe-out {
	from {
		transform: translateX(var(--reka-toast-swipe-end-x));
	}

	to {
		transform: translateX(calc(100% + 1rem));
	}
}

@media (prefers-reduced-motion: reduce) {
	.v-toast[data-state],
	.v-toast[data-swipe='end'] {
		animation: none;
	}
}

.track {
	position: absolute;
	inset-block-start: 0;
	inset-inline: 0;
	block-size: 0.25rem;
	background-color: var(--theme--background-normal);
}

.accent {
	display: block;
	block-size: 100%;
	background-color: var(--v-toast-accent);
	border-radius: 0.125rem;
}

.content {
	display: flex;
	flex: 1 0 0;
	flex-direction: column;
	gap: 0.625rem;
	min-inline-size: 0;
}

.header {
	display: flex;
	gap: 0.625rem;
	align-items: center;
}

.icon {
	--v-icon-size: 1rem;
	--v-icon-color: var(--v-toast-accent);

	display: flex;
	flex-shrink: 0;
	align-items: center;
	justify-content: center;
	inline-size: 1.25rem;
	block-size: 1.25rem;
	background-color: color-mix(in srgb, var(--theme--background), var(--v-toast-accent) 10%);
	border-radius: 0.25rem;
}

.text {
	flex: 1 0 0;
	min-inline-size: 0;
	overflow-wrap: break-word;
}

.title {
	color: var(--theme--foreground-accent);
	font-weight: 600;
	font-size: 0.875rem;
	line-height: 1.375rem;
}

.description {
	color: var(--theme--foreground);
	font-weight: 500;
	font-size: 0.8125rem;
	line-height: 1.125rem;
}

.actions {
	display: flex;
	flex-wrap: wrap;
	gap: 0.5rem;
	padding-inline-start: 1.875rem;
}

.action {
	block-size: 1.5rem;
	padding: 0 0.5rem;
	color: var(--theme--foreground);
	font-weight: 600;
	font-size: 0.8125rem;
	line-height: 1.1875rem;
	border: var(--theme--border-width) solid var(--theme--border-color);
	border-radius: 0.375rem;
	transition: background-color var(--fast) var(--transition);

	&:hover {
		background-color: var(--theme--background-normal);
	}
}

.close {
	--v-icon-color: var(--theme--foreground);

	display: flex;
	flex-shrink: 0;
	align-items: center;
	justify-content: center;
	inline-size: 1.25rem;
	block-size: 1.375rem;
	border-radius: 0.3rem;
}

.action:focus-visible,
.close:focus-visible {
	outline: var(--theme--border-width) solid var(--theme--primary);
	outline-offset: 0.125rem;
}
</style>
