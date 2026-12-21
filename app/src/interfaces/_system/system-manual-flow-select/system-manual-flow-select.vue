<script setup lang="ts">
import { FlowRaw } from '@directus/types';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import VSelect from '@/components/v-select/v-select.vue';
import { useFormFieldAria } from '@/composables/use-form-field-aria';
import { useFlowsStore } from '@/stores/flows';
import { translate } from '@/utils/translate-literal';

const props = defineProps<{ value: Record<string, unknown> | null; collectionName: string }>();
defineEmits<{ input: [value: string | null] }>();

const flowsStore = useFlowsStore();

const { t } = useI18n();

const flows = computed(() =>
	flowsStore.flows
		.filter(
			(flow: FlowRaw) =>
				flow.trigger === 'manual' &&
				flow.options &&
				flow.options.collections &&
				flow.options.collections.includes(props.collectionName) &&
				// Only flows that can be triggered from an item-page button
				['both', 'item', 'hidden'].includes(flow.options.location ?? 'both'),
		)
		.map((flow: FlowRaw) => ({
			value: flow.id,
			text: `${translate(flow.name)}${(flow.description && ': ' + flow.description) || ''}${flow.status !== 'active' ? ` (${t('inactive')})` : ''}`,
			icon: flow.icon,
			color: flow.color,
		})),
);

const fieldAria = useFormFieldAria();
</script>

<template>
	<VSelect
		v-bind="fieldAria"
		:model-value="value"
		:items="flows"
		item-icon="icon"
		item-color="color"
		show-deselect
		:placeholder="$t('select_a_flow')"
		@update:model-value="$emit('input', $event)"
	/>
</template>
