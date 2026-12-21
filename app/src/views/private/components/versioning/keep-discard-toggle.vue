<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import type { KeepDiscardValue } from './types';

const { disabled = false } = defineProps<{
	disabled?: boolean;
	ariaLabel?: string;
}>();

const value = defineModel<KeepDiscardValue>({ default: 'keep' });

const { t } = useI18n();

const options: { value: KeepDiscardValue; text: string }[] = [
	{ value: 'keep', text: t('keep') },
	{ value: 'discard', text: t('discard') },
];

const ARROW_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];

// Two options, so every arrow key means "the other one": no direction, RTL or wrapping to handle.
function focusOtherOption(event: KeyboardEvent) {
	if (!ARROW_KEYS.includes(event.key)) return;
	event.preventDefault();
	(event.target as HTMLElement).parentElement?.querySelector<HTMLElement>('.option:not(:focus)')?.focus();
}
</script>

<template>
	<div
		role="radiogroup"
		class="keep-discard-toggle"
		:class="{ disabled }"
		:aria-label
		:aria-disabled="disabled || undefined"
		@keydown="focusOtherOption"
	>
		<button
			v-for="option in options"
			:key="option.value"
			type="button"
			role="radio"
			class="option"
			:class="[option.value, { selected: !disabled && value === option.value }]"
			:aria-checked="!disabled && value === option.value"
			:disabled
			@click="value = option.value"
		>
			{{ option.text }}
		</button>
	</div>
</template>

<style lang="scss" scoped>
.keep-discard-toggle {
	--keep-discard-toggle--padding: 0.25rem;
	--keep-discard-toggle--gap: 0.25rem;
	--keep-discard-toggle--border-radius: var(--theme--border-radius);
	--keep-discard-toggle--border-color: var(--theme--border-color);
	--keep-discard-toggle--background: transparent;
	--keep-discard-toggle--option--height: 1.5rem;
	--keep-discard-toggle--option--min-width: 4rem;
	--keep-discard-toggle--option--padding: 0.25rem 0.5rem;
	--keep-discard-toggle--option--border-radius: 0.1875rem;
	--keep-discard-toggle--option--color: var(--theme--foreground);
	--keep-discard-toggle--option--background: transparent;

	display: inline-flex;
	gap: var(--keep-discard-toggle--gap);
	padding: var(--keep-discard-toggle--padding);
	border: var(--theme--border-width) solid var(--keep-discard-toggle--border-color);
	border-radius: var(--keep-discard-toggle--border-radius);
	background: var(--keep-discard-toggle--background);

	.option {
		--focus-ring-radius: var(--keep-discard-toggle--option--border-radius);

		display: flex;
		align-items: center;
		justify-content: center;
		block-size: var(--keep-discard-toggle--option--height);
		min-inline-size: var(--keep-discard-toggle--option--min-width);
		padding: var(--keep-discard-toggle--option--padding);
		border-radius: var(--keep-discard-toggle--option--border-radius);
		color: var(--keep-discard-toggle--option--color);
		background: var(--keep-discard-toggle--option--background);
		font-size: 0.8125rem;
		font-weight: var(--theme--fonts--title--font-weight);
		line-height: 1.1875rem;
		white-space: nowrap;

		&:disabled {
			cursor: not-allowed;
		}
	}

	.option.selected {
		--keep-discard-toggle--option--color: var(--foreground-inverted);

		&.keep {
			--keep-discard-toggle--option--background: var(--theme--foreground-accent);
		}

		&.discard {
			--keep-discard-toggle--option--background: var(--theme--danger);
		}
	}

	.option:not(.selected, :disabled):hover {
		--keep-discard-toggle--option--background: var(--theme--background-normal);
	}

	&.disabled {
		--keep-discard-toggle--background: var(--theme--background-subdued);
		--keep-discard-toggle--option--color: var(--theme--foreground-subdued);
	}
}
</style>
