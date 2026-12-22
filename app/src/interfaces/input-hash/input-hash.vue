<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import VIcon from '@/components/v-icon/v-icon.vue';
import VInput from '@/components/v-input.vue';
import { useFormFieldAria } from '@/composables/use-form-field-aria';

const props = defineProps<{
	value: string | null;
	disabled?: boolean;
	nonEditable?: boolean;
	placeholder?: string;
	masked?: boolean;
	autocomplete?: string;
}>();

const emit = defineEmits(['input']);

defineOptions({
	inheritAttrs: false,
});

const { t } = useI18n();

const isHashed = ref(false);
const localValue = ref<string | null>(null);

const autocomplete = computed(() => {
	if (props.autocomplete) return props.autocomplete;

	if (props.masked) return 'new-password';

	return 'off';
});

const internalPlaceholder = computed(() => {
	return isHashed.value ? t('value_securely_stored') : props.placeholder;
});

watch(
	() => props.value,
	(newValue) => {
		isHashed.value = !!(newValue && newValue.length > 0);

		// Once an entered value is persisted, props.value becomes the stored hash,
		// Reset localValue so the field reflects the securely-stored (hashed) state.
		if (newValue !== localValue.value) {
			localValue.value = null;
		}
	},
	{ immediate: true },
);

function emitValue(newValue: string) {
	emit('input', newValue);
	localValue.value = newValue;
}

function clearValue() {
	localValue.value = null;
	emit('input', null);
}

const fieldAria = useFormFieldAria();
</script>

<template>
	<VInput
		v-bind="fieldAria"
		:placeholder="internalPlaceholder"
		:disabled
		:non-editable
		:type="masked ? 'password' : 'text'"
		:autocomplete
		:model-value="localValue ?? ''"
		:class="{ hashed: isHashed && !localValue, 'non-editable': nonEditable }"
		@update:model-value="emitValue"
	>
		<template #append>
			<VIcon class="lock" :class="{ disabled }" :name="isHashed && !localValue ? 'lock' : 'lock_open'" />
			<VIcon
				v-if="(isHashed || localValue) && !disabled && !nonEditable"
				v-tooltip="t('clear_value')"
				class="clear"
				name="close"
				clickable
				@click.stop="clearValue"
			/>
		</template>
	</VInput>
</template>

<style lang="scss" scoped>
.v-input {
	--v-input-font-family: var(--theme--fonts--monospace--font-family);
	--v-icon-color: var(--theme--warning);

	&.hashed {
		--v-icon-color: var(--theme--primary);
	}
}

.clear {
	--v-icon-color: var(--theme--form--field--input--foreground-subdued);
}

.lock {
	--v-icon-color: var(--theme--warning);

	margin-inline-end: 0.25rem;

	&.disabled {
		--v-icon-color: var(--theme--form--field--input--foreground-subdued);
	}

	.hashed &:not(.disabled),
	.hashed.non-editable & {
		--v-icon-color: var(--theme--primary);
	}
}

.hashed:not(.disabled),
.hashed.non-editable {
	--v-input-placeholder-color: var(--theme--primary);
}
</style>
