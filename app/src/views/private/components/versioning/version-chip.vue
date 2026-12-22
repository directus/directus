<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { VersionChipVariant } from './types';
import VChip from '@/components/v-chip.vue';
import VIcon from '@/components/v-icon/v-icon.vue';
import VTextOverflow from '@/components/v-text-overflow.vue';

interface VariantConfig {
	kind: 'primary' | 'secondary' | 'neutral' | 'success' | 'warning';
	labelKey: string;
	outlined?: boolean;
	dot?: boolean;
	icon?: string;
}

const {
	variant,
	label,
	clickable = false,
	disabled = false,
} = defineProps<{
	variant: VersionChipVariant;
	/** Overrides the variant's default label. Always pass it for `version` and `pinned`. */
	label?: string;
	clickable?: boolean;
	disabled?: boolean;
}>();

const { t } = useI18n();

const variants: Record<VersionChipVariant, VariantConfig> = {
	published: { kind: 'success', dot: true, labelKey: 'published' },
	unpublished: { kind: 'neutral', dot: true, labelKey: 'unpublished' },
	archived: { kind: 'warning', dot: true, labelKey: 'archived' },
	draft: { kind: 'secondary', icon: 'draft', labelKey: 'draft' },
	version: { kind: 'neutral', labelKey: 'version' },
	live: { kind: 'success', icon: 'sensors', labelKey: 'live' },
	versioned: { kind: 'primary', icon: 'public', labelKey: 'versioned' },
	editing: { kind: 'neutral', icon: 'edit', labelKey: 'editing' },
	'new-draft': { kind: 'neutral', outlined: true, icon: 'add', labelKey: 'new_draft' },
	pinned: { kind: 'neutral', icon: 'keep', labelKey: 'version' },
	'any-version': { kind: 'neutral', outlined: true, icon: 'content_copy', labelKey: 'all_versions' },
};

const config = computed(() => variants[variant]);
const hasLeading = computed(() => Boolean(config.value.dot || config.value.icon));
const displayLabel = computed(() => label ?? t(config.value.labelKey));
const showArrow = computed(() => clickable || variant === 'pinned' || variant === 'any-version');
</script>

<template>
	<VChip
		:kind="config.kind"
		:outlined="config.outlined"
		:clickable
		:disabled
		:label="false"
		class="version-chip"
		:class="[variant, { 'has-leading': hasLeading, 'has-arrow': showArrow }]"
	>
		<span class="content">
			<span v-if="config.dot" class="dot" aria-hidden="true" />
			<VIcon v-else-if="config.icon" :name="config.icon" class="leading-icon" aria-hidden="true" />
			<VTextOverflow class="text" :text="displayLabel" placement="bottom" />
			<VIcon v-if="showArrow" name="arrow_drop_down" class="arrow" aria-hidden="true" />
		</span>
	</VChip>
</template>

<style lang="scss" scoped>
.version-chip.v-chip {
	--version-chip--height: 1.25rem;
	--version-chip--max-width: 10rem;
	--version-chip--gap: 0.25rem;
	--version-chip--border-radius: 0.25rem;
	--version-chip--icon-size: 0.875rem;
	--version-chip--dot-size: 0.4375rem;
	--version-chip--arrow-size: 1rem;
	--version-chip--padding-start: 0.25rem;
	--version-chip--padding-end: 0.375rem;
	--height: var(--version-chip--height);
	--v-chip-padding: 0 var(--version-chip--padding-end) 0 var(--version-chip--padding-start);
	--v-chip-font-weight: var(--theme--fonts--title--font-weight);
	--focus-ring-radius: var(--version-chip--border-radius);

	max-inline-size: var(--version-chip--max-width);
	font-size: 0.8125rem;
	line-height: 1.1875rem;
	border-radius: var(--version-chip--border-radius);

	&:not(.has-leading) {
		--version-chip--padding-start: 0.375rem;
	}

	&.has-arrow {
		--version-chip--padding-end: 0.125rem;
	}

	&:not(.clickable) {
		--v-chip-border-color-hover: var(--v-chip-border-color);
	}

	&.new-draft {
		--v-chip-border-color: var(--theme--border-color-accent);
	}

	&.any-version {
		--v-chip-border-color: var(--theme--border-color);
	}

	&.pinned {
		--v-chip-background-color: var(--theme--background-normal);
	}
}

.content {
	--padding: calc(var(--version-chip--padding-start) + var(--version-chip--padding-end));

	display: flex;
	gap: var(--version-chip--gap);
	align-items: center;
	max-inline-size: calc(var(--version-chip--max-width) - var(--padding) - 2 * var(--theme--border-width));
}

.dot {
	display: flex;
	flex-shrink: 0;
	align-items: center;
	justify-content: center;
	inline-size: var(--version-chip--icon-size);
	block-size: var(--version-chip--icon-size);

	&::before {
		inline-size: var(--version-chip--dot-size);
		block-size: var(--version-chip--dot-size);
		background-color: currentcolor;
		border-radius: 50%;
		content: '';
	}
}

.leading-icon {
	--v-icon-size: var(--version-chip--icon-size);

	flex-shrink: 0;
}

.text {
	min-inline-size: 0;
}

.arrow {
	--v-icon-size: var(--version-chip--arrow-size);

	flex-shrink: 0;
}
</style>
