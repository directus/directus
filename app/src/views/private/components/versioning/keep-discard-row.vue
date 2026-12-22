<script setup lang="ts">
import { useId } from 'vue';
import { useI18n } from 'vue-i18n';
import { type RouteLocationRaw, RouterLink } from 'vue-router';
import KeepDiscardToggle from './keep-discard-toggle.vue';
import type { KeepDiscardValue } from './types';
import VIcon from '@/components/v-icon/v-icon.vue';
import VListItem from '@/components/v-list-item.vue';

const {
	title,
	count,
	invalidCount = 0,
	to,
} = defineProps<{
	title: string;
	count: number;
	invalidCount?: number;
	/** Where the open-in-new icon next to the title links to, such as the collection filtered to this group */
	to?: RouteLocationRaw;
}>();

const value = defineModel<KeepDiscardValue>({ default: 'keep' });

const { t } = useI18n();

const titleId = useId();
</script>

<template>
	<VListItem class="keep-discard-row" block grow>
		<div class="text">
			<div class="title">
				<span :id="titleId">{{ title }}</span>
				<RouterLink
					v-if="to"
					:to
					target="_blank"
					class="open"
					:aria-label="t('open_in_new_window')"
					:aria-describedby="titleId"
				>
					<VIcon name="open_in_new" />
				</RouterLink>
			</div>

			<div class="counts">
				<span class="count">
					<VIcon name="database" />
					{{ t('item_count', count) }}
				</span>
				<span v-if="invalidCount > 0" class="invalid">
					<VIcon name="warning" />
					{{ t('invalid_count', { count: invalidCount }) }}
				</span>
			</div>
		</div>

		<span v-if="invalidCount > 0" class="needs-to-be-resolved">{{ t('needs_to_be_resolved') }}</span>
		<KeepDiscardToggle v-else v-model="value" :disabled="count === 0" :aria-labelledby="titleId" />
	</VListItem>
</template>

<style lang="scss" scoped>
.keep-discard-row {
	--keep-discard-row--padding: 0.5625rem 0.5rem 0.5625rem 0.875rem;
	--keep-discard-row--gap: 0.375rem;
	--keep-discard-row--icon-size: 0.875rem;
	--keep-discard-row--meta-color: var(--theme--foreground-subdued);
	--v-list-item-padding: var(--keep-discard-row--padding);

	gap: 0.75rem;
	align-items: center;

	.text {
		display: flex;
		flex: 1;
		min-inline-size: 0;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.25rem;
	}

	.title,
	.counts,
	.count,
	.invalid {
		display: flex;
		align-items: center;
		gap: var(--keep-discard-row--gap);
	}

	.title {
		color: var(--theme--foreground);
		font-size: 0.875rem;
		line-height: 1.1875rem;
	}

	.open {
		--v-icon-size: var(--keep-discard-row--icon-size);
		--v-icon-color: var(--keep-discard-row--meta-color);

		display: flex;

		&:hover {
			--v-icon-color: var(--theme--foreground);
		}
	}

	.counts {
		--v-icon-size: var(--keep-discard-row--icon-size);
		--v-icon-color: currentColor;

		color: var(--keep-discard-row--meta-color);
		font-size: 0.75rem;
		line-height: 0.875rem;
	}

	.invalid {
		padding-inline-start: var(--keep-discard-row--gap);
		border-inline-start: var(--theme--border-width) solid var(--theme--border-color);
		color: var(--theme--danger);
	}

	.needs-to-be-resolved {
		padding-inline: 0.25rem;
		color: var(--theme--danger);
		font-size: 0.875rem;
		font-weight: var(--theme--fonts--title--font-weight);
		white-space: nowrap;
	}
}
</style>
