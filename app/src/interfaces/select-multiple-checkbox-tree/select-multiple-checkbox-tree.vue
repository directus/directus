<script setup lang="ts">
import { debounce } from 'lodash-es';
import { computed, ref, toRefs, watch } from 'vue';
import VCheckboxTree from '@/components/v-checkbox-tree/v-checkbox-tree.vue';
import VIcon from '@/components/v-icon/v-icon.vue';
import VInput from '@/components/v-input.vue';
import VNotice from '@/components/v-notice.vue';

export type Choice = {
	text: string;
	value: string | number;
	children?: Choice[];
};

const props = withDefaults(
	defineProps<{
		value?: string[] | null;
		disabled?: boolean;
		nonEditable?: boolean;
		choices?: Choice[];
		valueCombining?: 'all' | 'branch' | 'leaf' | 'indeterminate' | 'exclusive';
	}>(),
	{
		value: () => [],
		choices: () => [],
		valueCombining: 'all',
	},
);

defineEmits(['input']);

const search = ref('');

const { choices, value } = toRefs(props);
const items = computed(() => choices.value || []);

const showSelectionOnly = ref(false);

const setSearchDebounced = debounce((val: string) => {
	searchDebounced.value = val;
}, 250);

watch(search, setSearchDebounced);

const searchDebounced = ref('');
</script>

<template>
	<VNotice v-if="items.length === 0" type="info">
		{{ $t('no_options_available') }}
	</VNotice>
	<div v-else class="select-multiple-checkbox-tree" :class="{ disabled, 'non-editable': nonEditable }">
		<div v-if="items.length > 10" class="search">
			<VInput v-model="search" class="input" type="text" :placeholder="$t('search')">
				<template #prepend>
					<VIcon name="search" />
				</template>

				<template v-if="search" #append>
					<VIcon name="clear" clickable :aria-label="$t('clear_value')" @click="search = ''" />
				</template>
			</VInput>
		</div>

		<VCheckboxTree
			:model-value="value"
			:search="searchDebounced"
			:disabled
			:non-editable
			:choices="items"
			:value-combining="valueCombining"
			:show-selection-only="showSelectionOnly"
			@update:model-value="$emit('input', $event)"
		/>

		<div class="footer">
			<button
				:class="{ active: showSelectionOnly === false }"
				:disabled="disabled && !nonEditable"
				@click="showSelectionOnly = false"
			>
				{{ $t('interfaces.select-multiple-checkbox-tree.show_all') }}
			</button>
			/
			<button
				:class="{ active: showSelectionOnly === true }"
				:disabled="(disabled && !nonEditable) || value == null || value.length === 0"
				@click="showSelectionOnly = true"
			>
				{{ $t('interfaces.select-multiple-checkbox-tree.show_selected') }}
			</button>
		</div>
	</div>
</template>

<style scoped lang="scss">
.select-multiple-checkbox-tree {
	max-block-size: var(--input-height-xl);
	overflow: auto;
	background-color: var(--theme--form--field--input--background);
	border: var(--theme--border-width) solid var(--theme--form--field--input--border-color);
	border-radius: var(--theme--border-radius);

	&.disabled:not(.non-editable) {
		background-color: var(--theme--form--field--input--background-subdued);
	}
}

.search {
	position: sticky;
	inset-block-start: 0;
	z-index: 2;
	padding: 0.5625rem;
	padding-block-end: 0;
}

.search .v-input {
	box-shadow: 0 0 4px 4px var(--theme--background);
}

.footer {
	position: sticky;
	inset-inline-end: 0;
	inset-block-end: 0;
	z-index: 2;
	float: inline-end;
	inline-size: max-content;
	padding: 0.25rem 0.4375rem;
	text-align: end;
	background-color: var(--theme--form--field--input--background);
	border-start-start-radius: var(--theme--border-radius);

	.disabled:not(.non-editable) & {
		color: var(--theme--form--field--input--foreground-subdued);
		background-color: var(--theme--form--field--input--background-subdued);
	}
}

.footer > button {
	color: var(--theme--form--field--input--foreground-subdued);
	cursor: pointer;
	transition: color var(--fast) var(--transition);
}

.footer > button:hover {
	color: var(--theme--form--field--input--foreground);
}

.footer > button.active {
	color: var(--theme--primary);
}

.footer > button:disabled {
	color: var(--theme--form--field--input--foreground-subdued);
	cursor: not-allowed;
}
</style>
