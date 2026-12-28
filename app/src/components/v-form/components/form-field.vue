<script setup lang="ts">
import { ValidationError } from '@directus/types';
import { parseJSON } from '@directus/utils';
import { isEqual } from 'lodash-es';
import { computed, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ComparisonContext, FormField } from '../types';
import FormFieldInterface from './form-field-interface.vue';
import FormFieldLabel from './form-field-label.vue';
import FormFieldMenu, { type MenuOptions } from './form-field-menu.vue';
import FormFieldRawEditor from './form-field-raw-editor.vue';
import VIcon from '@/components/v-icon/v-icon.vue';
import VMenu from '@/components/v-menu.vue';
import { useClipboard } from '@/composables/use-clipboard';
import { CollabFieldContext } from '@/composables/use-collab';
import { useExtension } from '@/composables/use-extension';
import { provideFormFieldAria } from '@/composables/use-form-field-aria';
import type { ContentVersionMaybeNew } from '@/types/versions';
import { isFieldCollectionInactive } from '@/utils/collection-status';
import { formatFieldFunction } from '@/utils/format-field-function';
import CollabIndicatorField from '@/views/private/components/collab/CollabIndicatorField.vue';

const props = withDefaults(
	defineProps<{
		field: FormField;
		batchMode?: boolean;
		batchActive?: boolean;
		comparison?: ComparisonContext;
		comparisonActive?: boolean;
		disabled?: boolean;
		nonEditable?: boolean;
		modelValue?: any;
		initialValue?: any;
		primaryKey?: string | number;
		loading?: boolean;
		validationError?: ValidationError;
		autofocus?: boolean;
		badge?: string;
		rawEditorEnabled?: boolean;
		rawEditorActive?: boolean;
		disabledMenuOptions?: MenuOptions[];
		disabledMenu?: boolean;
		direction?: string;
		version?: ContentVersionMaybeNew | null;
		canAutoSwitchToDraft?: boolean;
		collabFieldContext?: CollabFieldContext;
	}>(),
	{
		modelValue: undefined,
		initialValue: undefined,
		primaryKey: undefined,
		validationError: undefined,
		badge: undefined,
		direction: undefined,
		collabFieldContext: () => ({
			onFieldUpdate: () => {},
			onFieldUnset: () => {},
			onFocus: () => {},
			onBlur: () => {},
			focusedBy: ref(undefined),
		}),
	},
);

const emit = defineEmits(['toggle-batch', 'toggle-raw', 'unset', 'update:modelValue', 'setFieldValue']);

const { t } = useI18n();

const collectionInactive = computed(() => isFieldCollectionInactive(props.field));

const fieldInterface = useExtension(
	'interface',
	computed(() => props.field?.meta?.interface ?? null),
);

const { focusedBy, onFieldUnset, onFieldUpdate, onBlur, onFocus } = props.collabFieldContext;

const isDisabled = computed(() => {
	if (props.disabled) return true;
	if (props.field?.meta?.readonly === true) return true;
	if (props.batchMode && props.batchActive === false) return true;
	if (focusedBy.value) return true;
	return false;
});

const isNonEditable = computed(() => {
	if (props.nonEditable) return true;
	if (props.field?.meta?.non_editable === true) return true;
	// Readonly relational fields stay browsable, while fields disabled for other reasons are fully frozen
	if (props.batchMode || collectionInactive.value) return false;
	return props.field?.meta?.readonly === true && fieldInterface.value?.relational === true;
});

const isLabelHidden = computed(() => {
	if ((props.batchMode || !!props.comparison) && !props.field.meta?.special?.includes('no-data')) return false;
	return props.field.hideLabel;
});

const labelId = useId();
const noteId = useId();
const errorId = useId();

provideFormFieldAria(
	computed(() => {
		const describedby = [props.field.meta?.note && noteId, props.validationError && errorId].filter(Boolean).join(' ');

		return {
			label: props.field.name,
			labelledby: isLabelHidden.value ? undefined : labelId,
			describedby: describedby || undefined,
			required: props.field.meta?.required === true,
		};
	}),
);

// set by interfaces that lock themselves read-only for a data-integrity reason (not permissions),
// e.g. WYSIWYG content the editor can't represent; gates the field menu's raw-value editing
const interfaceLocked = ref(false);

const { internalValue, isEdited, defaultValue } = useComputedValues();

const { showRaw, copyRaw, pasteRaw, onRawValueSubmit } = useRaw();

const validationMessage = computed(() => {
	if (!props.validationError) return null;

	if (props.validationError.code === 'RECORD_NOT_UNIQUE') {
		return t('validationError.unique');
	} else {
		return t(`validationError.${props.validationError.type}`, props.validationError);
	}
});

const validationPrefix = computed(() => {
	if (!props.validationError) return null;

	if (props.validationError.field.includes('(') && props.validationError.field.includes(')')) {
		return formatFieldFunction(props.field.collection!, props.validationError.field) + ': ';
	}

	return null;
});

const showCustomValidationMessage = computed(() => {
	if (!props.validationError) return false;

	const customValidationMessage = !!props.field.meta?.validation_message;
	const hasCustomValidation = !!props.field.meta?.validation;

	return customValidationMessage && (!hasCustomValidation || props.validationError.code === 'FAILED_VALIDATION');
});

function emitValue(value: any) {
	if (
		(isEqual(value, props.initialValue) || (props.initialValue === undefined && isEqual(value, defaultValue.value))) &&
		props.batchMode === false
	) {
		unsetValue();
	} else {
		updateValue(value);
	}
}

function unsetValue() {
	onFieldUnset();
	emit('unset', props.field);
}

function updateValue(value: any) {
	onFieldUpdate(value);
	emit('update:modelValue', value);
}

function useRaw() {
	const showRaw = ref(false);

	const { copyToClipboard, pasteFromClipboard } = useClipboard();

	function onRawValueSubmit(value: any) {
		showRaw.value = false;
		emitValue(value);
	}

	async function copyRaw() {
		await copyToClipboard(internalValue.value);
	}

	async function pasteRaw() {
		const pastedValue = await pasteFromClipboard();
		if (!pastedValue) return;

		try {
			internalValue.value = parseJSON(pastedValue);
		} catch {
			internalValue.value = pastedValue;
		}

		emitValue(internalValue.value);
	}

	return { showRaw, copyRaw, pasteRaw, onRawValueSubmit };
}

function useComputedValues() {
	const defaultValue = computed<any>(() => props.field?.schema?.default_value);
	const internalValue = ref<any>(getInternalValue());

	const isEdited = computed(
		() => props.modelValue !== undefined && isEqual(props.modelValue, props.initialValue) === false,
	);

	watch(
		() => props.modelValue,
		() => {
			const newVal = getInternalValue();

			if (!isEqual(internalValue.value, newVal)) {
				internalValue.value = newVal;
			}
		},
	);

	return { internalValue, isEdited, defaultValue };

	function getInternalValue(): any {
		if (props.modelValue !== undefined) return props.modelValue;
		if (props.initialValue !== undefined) return props.initialValue;
		return defaultValue.value;
	}
}
</script>

<template>
	<div
		:data-primary-key="primaryKey"
		:data-collection="field.collection"
		:data-field="field.field"
		class="field"
		:class="[
			field.meta?.width || 'full',
			{
				invalid: validationError,
			},
		]"
	>
		<CollabIndicatorField v-if="isLabelHidden" :model-value="focusedBy" class="avatars" />

		<VMenu v-if="!isLabelHidden" :disabled="disabledMenu" placement="bottom-start" show-arrow arrow-placement="start">
			<template #activator="{ toggle, active }">
				<FormFieldLabel
					:field="field"
					:label-id="labelId"
					:toggle="toggle"
					:active="active"
					:batch-mode="batchMode"
					:batch-active="batchActive"
					:comparison="comparison"
					:comparison-active="comparisonActive"
					:edited="isEdited"
					:has-error="!!validationError"
					:badge="badge"
					:raw-editor-enabled="rawEditorEnabled"
					:raw-editor-active="rawEditorActive"
					:loading="loading"
					:focused-by="focusedBy"
					:disabled-menu="disabledMenu"
					@toggle-batch="$emit('toggle-batch', $event)"
					@toggle-raw="$emit('toggle-raw', $event)"
				/>
			</template>

			<FormFieldMenu
				:field="field"
				:model-value="internalValue"
				:initial-value="initialValue"
				:restricted="isDisabled"
				:interface-locked="interfaceLocked"
				:disabled-options="disabledMenuOptions"
				@update:model-value="emitValue($event)"
				@unset="unsetValue"
				@edit-raw="showRaw = true"
				@copy-raw="copyRaw"
				@paste-raw="pasteRaw"
			/>
		</VMenu>

		<div v-else-if="['full', 'fill'].includes(field.meta?.width ?? '') === false" class="label-spacer" />

		<FormFieldInterface
			:autofocus="autofocus"
			:model-value="internalValue"
			:field="field"
			:loading="loading"
			:batch-mode="batchMode"
			:batch-active="batchActive"
			:disabled="isDisabled"
			:non-editable="isNonEditable"
			:primary-key="primaryKey"
			:raw-editor-enabled="rawEditorEnabled"
			:raw-editor-active="rawEditorActive"
			:direction="direction"
			:comparison="comparison"
			:comparison-active="comparisonActive"
			:version
			:can-auto-switch-to-draft="canAutoSwitchToDraft"
			@update:model-value="emitValue($event)"
			@set-field-value="$emit('setFieldValue', $event)"
			@readonly="interfaceLocked = $event"
			@focusin="onFocus"
			@focusout="onBlur"
		/>

		<FormFieldRawEditor
			:show-modal="showRaw"
			:field="field"
			:current-value="internalValue"
			:disabled="isDisabled || interfaceLocked"
			@cancel="showRaw = false"
			@set-raw-value="onRawValueSubmit"
		/>

		<small v-if="collectionInactive" class="type-note">{{ $t('collection_inactive') }}</small>

		<small
			v-if="field.meta && field.meta.note"
			:id="noteId"
			v-md="{ value: field.meta.note, target: '_blank' }"
			class="type-note"
		/>

		<small v-if="validationError" :id="errorId" class="validation-error">
			<template v-if="showCustomValidationMessage">
				{{ field.meta?.validation_message }}
				<VIcon v-tooltip="validationMessage" small right name="help" />
			</template>
			<template v-else>{{ validationPrefix }}{{ validationMessage }}</template>
		</small>
	</div>
</template>

<style lang="scss" scoped>
.field {
	position: relative;

	> .avatars {
		position: absolute;
		inset-inline-end: 0;
		inset-block-end: calc(100% + 0.4375rem);
	}
}

.type-note {
	position: relative;
	display: block;
	max-inline-size: 29.25rem;
	margin-block-start: 0.25rem;

	:deep(a) {
		color: var(--theme--primary);
		text-decoration: underline;

		&:hover {
			color: var(--theme--primary-accent);
		}
	}
}

.invalid {
	margin: -0.6875rem;
	padding: 0.6875rem;
	background-color: var(--danger-alt);
	border-radius: var(--theme--border-radius);
	transition: var(--medium) var(--transition);
	transition-property: background-color, padding, margin;
}

.validation-error {
	display: flex;
	align-items: center;
	margin-block-start: 0.25rem;
	color: var(--theme--danger);
	font-style: italic;
}

.label-spacer {
	block-size: 1.5625rem;
}
</style>
