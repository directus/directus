<script setup lang="ts">
import { isEmpty, isEqual } from 'lodash-es';
import { computed, watch } from 'vue';
import VIcon from '@/components/v-icon/v-icon.vue';
import VSelect from '@/components/v-select/v-select.vue';
import { useFormFieldAria } from '@/composables/use-form-field-aria';

type Option = {
	text: string;
	value: string | number | boolean;
	icon?: string | null;
	color?: string | null;
	children?: Option[];
};

const props = defineProps<{
	value: string | number | null;
	disabled?: boolean;
	nonEditable?: boolean;
	choices?: Option[];
	icon?: string;
	allowNone?: boolean;
	placeholder?: string;
	allowOther?: boolean;
}>();

const emit = defineEmits(['input']);

const applyGlobalIcon = computed(() => props.choices?.some((choice) => choice.icon));

const items = computed(() => {
	if (!props.choices) {
		return [];
	}

	if (!applyGlobalIcon.value) {
		return props.choices;
	}

	return props.choices.map((choice) => {
		const choiceCopy = { ...choice };

		if (!choiceCopy.icon && !choiceCopy.color) {
			choiceCopy.icon = props.icon ?? null;
		}

		return choiceCopy;
	});
});

const showGlobalIcon = computed(() => {
	if (!props.icon) {
		return false;
	}

	if (!applyGlobalIcon.value) {
		return true;
	}

	if (isEmpty(props.value)) {
		return true;
	}

	return false;
});

watch(
	() => props.choices,
	(newChoices, oldChoices) => {
		if (
			props.value !== null &&
			!isEqual(newChoices, oldChoices) &&
			!newChoices?.some((choice) => choice.value === props.value)
		) {
			// Reset if the options have dynamically changed and the current value is not available anymore
			emit('input', null);
		}
	},
);

const fieldAria = useFormFieldAria();
</script>

<template>
	<VSelect
		v-bind="fieldAria"
		:model-value="value"
		:items="items"
		:disabled="disabled"
		:non-editable="nonEditable"
		:show-deselect="allowNone"
		item-icon="icon"
		item-color="color"
		:placeholder="placeholder || $t('select_an_item')"
		:allow-other="allowOther"
		@update:model-value="$emit('input', $event)"
	>
		<template v-if="showGlobalIcon" #prepend>
			<VIcon :name="icon" />
		</template>
	</VSelect>
</template>
