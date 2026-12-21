<script setup lang="ts">
import { omit } from 'lodash-es';
import { computed, useId } from 'vue';
import VCheckbox from '@/components/v-checkbox.vue';
import VSwitch from '@/components/v-switch.vue';
import { useFormFieldAria } from '@/composables/use-form-field-aria';

const props = withDefaults(
	defineProps<{
		value: boolean | null;
		disabled?: false;
		nonEditable?: boolean;
		label?: string;
		iconOn?: string;
		iconOff?: string;
		colorOn?: string;
		colorOff?: string;
		control?: 'checkbox' | 'switch';
	}>(),
	{
		iconOn: 'check_box',
		iconOff: 'check_box_outline_blank',
		colorOn: 'var(--theme--primary)',
		colorOff: 'var(--theme--form--field--input--foreground-subdued)',
		control: 'checkbox',
	},
);

defineEmits<{
	(e: 'input', value: boolean | null): void;
}>();

const fieldAria = useFormFieldAria();
const controlId = useId();

const controlAria = computed(() => {
	const fieldLabelId = fieldAria.value['aria-labelledby'];

	// the control references itself, so its name is the field label followed by its own text
	if (fieldLabelId) return { ...fieldAria.value, 'aria-labelledby': `${fieldLabelId} ${controlId}` };

	return props.label ? omit(fieldAria.value, 'aria-label') : fieldAria.value;
});
</script>

<template>
	<VSwitch
		v-if="control === 'switch'"
		:id="controlId"
		v-bind="controlAria"
		block
		:label="label || $t('enabled')"
		:model-value="value"
		:indeterminate="value === null"
		:disabled="disabled"
		:non-editable="nonEditable"
		:style="{
			'--v-switch-color': colorOn,
			'--v-switch-unchecked-color': colorOff,
		}"
		@update:model-value="$emit('input', $event)"
	/>
	<VCheckbox
		v-else
		:id="controlId"
		v-bind="controlAria"
		block
		:icon-on="iconOn"
		:icon-off="iconOff"
		:label="label || $t('enabled')"
		:model-value="value"
		:indeterminate="value === null"
		:disabled="disabled"
		:non-editable="nonEditable"
		:style="{
			'--v-checkbox-color': colorOn,
			'--v-checkbox-unchecked-color': colorOff,
		}"
		@update:model-value="$emit('input', $event)"
	/>
</template>
