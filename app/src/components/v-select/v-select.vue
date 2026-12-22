<script setup lang="ts">
import { type OtherValue, useCustomSelection, useCustomSelectionMultiple } from '@directus/composables';
import { Placement } from '@popperjs/core';
import { debounce, get, isArray } from 'lodash-es';
import { computed, Ref, ref, toRefs, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import SelectListItem from './select-list-item.vue';
import SelectListItemGroup from './SelectListItemGroup.vue';
import { Option } from './types';
import VCheckbox from '@/components/v-checkbox.vue';
import VDivider from '@/components/v-divider.vue';
import VIcon from '@/components/v-icon/v-icon.vue';
import VInput from '@/components/v-input.vue';
import VListItemContent from '@/components/v-list-item-content.vue';
import VListItemIcon from '@/components/v-list-item-icon.vue';
import VListItem from '@/components/v-list-item.vue';
import VList from '@/components/v-list.vue';
import VMenu from '@/components/v-menu.vue';
import { useAriaAttrs } from '@/composables/use-aria-attrs';
import { useFocusin } from '@/composables/use-focusin';
import DisplayColor from '@/displays/color/color.vue';

type ItemsRaw = (string | any)[];
type InputValue = string[] | string | number | null;

const props = withDefaults(
	defineProps<{
		/** The items that should be selectable */
		items: ItemsRaw;
		/** Which key in items is used to display the text */
		itemText?: string;
		/** Which key in items is used to model the active state */
		itemValue?: string;
		/** Which key in items is used to show an icon */
		itemIcon?: string | null;
		/** Which key in items is used to show an icon color */
		itemColor?: string | null;
		/** Which font family to use for checkbox item label */
		itemLabelFontFamily?: string;
		/** Which key in items is used to model the disabled state */
		itemDisabled?: string;
		/** Which key in items is used to model the selectable state */
		itemSelectable?: string;
		/** Which key in items is used to render the children */
		itemChildren?: string;
		/** Which items should be shown as selected, depending on their value */
		modelValue?: InputValue;
		/** Allow to select multiple values */
		multiple?: boolean;
		/** Allow to select the parent of a group */
		groupSelectable?: boolean;
		/** Require a minimum selection of at least one element */
		mandatory?: boolean;
		/** Text that is displayed when no items are selected */
		placeholder?: string | null;
		/** Spreads the select element to it's maximal width */
		fullWidth?: boolean;
		/** Disables any interaction */
		disabled?: boolean;
		/** Set the non-editable state for the select */
		nonEditable?: boolean;
		/** Allow to deselect all currently selected items */
		showDeselect?: boolean;
		/** Allow to enter custom values */
		allowOther?: boolean;
		/** Closes the dropdown after an items has been selected  */
		closeOnContentClick?: boolean;
		/** Renders the element inline, good for seamless selections */
		inline?: boolean;
		/** Attach the menu to an input */
		attached?: boolean;
		/** Show an arrow pointer */
		showArrow?: boolean;
		label?: boolean;
		/** Translation strings to replace items naming */
		allItemsTranslation?: string;
		itemCountTranslation?: string;
		/** Limits the amount of items inside the preview */
		multiplePreviewThreshold?: number;
		/** The direction the menu should open */
		placement?: Placement;
		menuFullHeight?: boolean;
	}>(),
	{
		itemText: 'text',
		itemValue: 'value',
		itemIcon: null,
		itemDisabled: 'disabled',
		itemSelectable: 'selectable',
		itemChildren: 'children',
		modelValue: null,
		mandatory: true,
		placeholder: null,
		fullWidth: true,
		closeOnContentClick: true,
		attached: undefined,
		showArrow: undefined,
		multiplePreviewThreshold: 3,
		placement: 'bottom',
	},
);

const emit = defineEmits(['update:modelValue', 'group-toggle']);

defineOptions({ inheritAttrs: false });

const { ariaAttrs, rootAttrs } = useAriaAttrs();

const { t } = useI18n();

const menu = useTemplateRef('menu');

const { active: menuActive } = useFocusin(menu);

const { internalItems, internalItemsCount, internalSearch } = useItems();
const { displayValue } = useDisplayValue();
const { modelValue } = toRefs(props);

const { otherValue, usesOtherValue } = useCustomSelection(modelValue as Ref<string>, internalItems, (value) =>
	emit('update:modelValue', value),
);

const { otherValues, addOtherValue, setOtherValue } = useCustomSelectionMultiple(
	modelValue as Ref<string[]>,
	internalItems,
	(value) => emit('update:modelValue', value),
);

const isDisabled = computed(() => {
	const hasSelection = Array.isArray(modelValue.value) && modelValue.value.length > 0;
	return props.disabled && !(props.nonEditable && props.multiple && hasSelection);
});

const search = ref<string | null>(null);

watch(
	search,
	debounce((val: string | null) => {
		internalSearch.value = val;
	}, 250),
);

function onBlurCustomInput(otherVal: OtherValue) {
	return (otherVal.value === null || otherVal.value?.length === 0) && setOtherValue(otherVal.key, null);
}

function useItems() {
	const internalSearch = ref<string | null>(null);

	const internalItems = computed(() => {
		const parseItem = (item: Record<string, any> | string): Option => {
			if (typeof item === 'string') {
				return {
					text: item,
					value: item,
					hidden: internalSearch.value ? !filterItem(item) : false,
				};
			}

			if (item.divider === true) return { value: null, divider: true };

			const text = get(item, props.itemText);
			const value = get(item, props.itemValue);
			const children = get(item, props.itemChildren) ? get(item, props.itemChildren).map(parseItem) : null;

			return {
				text,
				value,
				icon: props.itemIcon ? get(item, props.itemIcon) : undefined,
				color: props.itemColor ? get(item, props.itemColor) : undefined,
				disabled: get(item, props.itemDisabled),
				selectable: get(item, props.itemSelectable),
				children: children
					? children.filter((childItem: Record<string, any>) =>
							filterItem(childItem.text, childItem.value, childItem.children),
						)
					: children,
				hidden: internalSearch.value ? !filterItem(text, value, item.children) : false,
			};
		};

		const filterItem = (
			text: string | undefined,
			value?: string | number | null,
			children?: Record<string, any>[] | null,
		): boolean => {
			if (!internalSearch.value) return true;

			const searchValue = internalSearch.value.toLowerCase();

			return children
				? isMatchingCurrentItem(text, value, searchValue) ||
						children.some((childItem: Record<string, any>) =>
							filterItem(get(childItem, props.itemText), get(childItem, props.itemValue), childItem.children),
						)
				: isMatchingCurrentItem(text, value, searchValue);

			function isMatchingCurrentItem(
				text: string | undefined,
				value: string | number | null | undefined,
				searchValue: string,
			): boolean {
				return (
					(text ? String(text).toLowerCase().includes(searchValue) : false) ||
					(value ? String(value).toLowerCase().includes(searchValue) : false)
				);
			}
		};

		return props.items.map(parseItem);
	});

	const internalItemsCount = computed<number>(() => {
		const countItems = (items: Option[]): number => {
			const count = items.reduce((acc, item): number => {
				if (item?.children) {
					acc += countItems(item.children);
				}

				return acc + 1;
			}, 0);

			return count;
		};

		return countItems(props.items);
	});

	return { internalItems, internalItemsCount, internalSearch };
}

function useDisplayValue() {
	const displayValue = computed(() => {
		if (Array.isArray(props.modelValue)) {
			if (props.modelValue.length < props.multiplePreviewThreshold) {
				return {
					text: props.modelValue
						.map((value) => {
							return getItemForValue(value)?.text || value;
						})
						.join(', '),
				};
			} else {
				const itemCount = internalItems.value.length + otherValues.value.length;
				const selectionCount = props.modelValue.length;

				if (itemCount === selectionCount) {
					return { text: t(props.allItemsTranslation ?? 'all_items') };
				} else {
					return { text: t(props.itemCountTranslation ?? 'item_count', selectionCount) };
				}
			}
		}

		if (props.multiple) {
			return { text: t(props.itemCountTranslation ?? 'item_count', 0) };
		}

		const item = getItemForValue(props.modelValue);
		return { text: item?.text || props.modelValue, icon: item?.icon, color: item?.color };
	});

	return { displayValue };

	function getItemForValue(value: string | number | null) {
		return findValue(internalItems.value);

		function findValue(choices: Option[]): Option | undefined {
			let textValue: Option | undefined = choices.find((item) => item.value === value);

			for (const choice of choices) {
				if (!textValue) {
					if (choice.children) {
						textValue = findValue(choice.children);
					}
				}
			}

			return textValue;
		}
	}
}
</script>

<template>
	<VMenu
		ref="menu"
		v-model="menuActive"
		v-bind="rootAttrs"
		class="v-select"
		:disabled="isDisabled"
		:attached="attached ?? !inline"
		:show-arrow="showArrow ?? inline"
		:close-on-content-click="closeOnContentClick"
		:placement="placement"
		:full-height="menuFullHeight"
	>
		<template #activator="{ toggle, active }">
			<button
				v-if="inline"
				v-bind="ariaAttrs"
				type="button"
				:disabled="disabled"
				:aria-pressed="active"
				class="inline-display"
				:class="{ placeholder: !displayValue.text, label, active, disabled }"
				@click="toggle"
			>
				<slot name="preview">{{ displayValue.text || placeholder }}</slot>
				<VIcon name="expand_more" :class="{ active }" />
			</button>
			<slot
				v-else
				name="preview"
				v-bind="{
					toggle: toggle,
					active: active,
				}"
			>
				<VInput
					v-bind="ariaAttrs"
					:full-width="fullWidth"
					readonly
					:model-value="displayValue.text"
					clickable
					:placeholder="placeholder"
					:disabled="isDisabled"
					:non-editable="nonEditable"
					:active="active"
					@click="toggle"
					@keydown:enter="toggle"
					@keydown:space="toggle"
				>
					<template v-if="$slots.prepend || displayValue.icon || displayValue.color" #prepend>
						<slot v-if="$slots.prepend" name="prepend" />
						<VIcon v-else-if="displayValue.icon" :name="displayValue.icon" :color="displayValue.color" small />
						<DisplayColor v-else-if="displayValue.color" :value="displayValue.color" />
					</template>
					<template #append>
						<VIcon name="expand_more" :class="{ active }" />
						<slot name="append" />
					</template>
				</VInput>
			</slot>
		</template>

		<VList class="list" :mandatory="mandatory" @toggle="$emit('group-toggle', $event)">
			<template v-if="showDeselect && !nonEditable">
				<VListItem
					clickable
					:disabled="modelValue === null || (Array.isArray(modelValue) && !modelValue.length)"
					@click="$emit('update:modelValue', null)"
				>
					<VListItemIcon v-if="multiple === true">
						<VIcon name="close" />
					</VListItemIcon>
					<VListItemContent>
						{{ multiple ? $t('deselect_all') : $t('deselect') }}
					</VListItemContent>
					<VListItemIcon v-if="multiple === false">
						<VIcon name="close" />
					</VListItemIcon>
				</VListItem>
				<VDivider />
			</template>

			<VListItem v-if="internalItemsCount === 0 && !allowOther">
				<VListItemContent>
					{{ $t('no_options_available') }}
				</VListItemContent>
			</VListItem>

			<VListItem v-if="internalItemsCount > 10 || search">
				<VListItemContent>
					<VInput
						v-model="search"
						autofocus
						small
						:placeholder="$t('search')"
						:aria-label="$t('search')"
						@click.stop.prevent
					>
						<template #append>
							<VIcon small name="search" />
						</template>
					</VInput>
				</VListItemContent>
			</VListItem>

			<template v-for="(item, index) in internalItems" :key="index">
				<SelectListItemGroup
					v-if="item.children"
					:item="item"
					:item-label-font-family="itemLabelFontFamily"
					:model-value="modelValue"
					:multiple="multiple"
					:group-selectable="groupSelectable"
					:non-editable="nonEditable"
					@update:model-value="$emit('update:modelValue', $event)"
				/>
				<SelectListItem
					v-else
					:model-value="modelValue"
					:item="item"
					:item-label-font-family="itemLabelFontFamily"
					:multiple="multiple"
					:non-editable="nonEditable"
					@update:model-value="$emit('update:modelValue', $event)"
				/>
			</template>

			<VListItem v-if="allowOther && multiple === false" :active="usesOtherValue" @click.stop>
				<VListItemContent>
					<input
						v-model="otherValue"
						class="other-input"
						:placeholder="$t('other')"
						@focus="otherValue ? $emit('update:modelValue', otherValue) : null"
					/>
				</VListItemContent>
			</VListItem>

			<template v-if="allowOther && multiple === true">
				<VListItem
					v-for="otherVal in otherValues"
					:key="otherVal.key"
					:active="
						(modelValue && (typeof modelValue === 'string' || isArray(modelValue)) ? modelValue : []).includes(
							otherVal.value,
						)
					"
				>
					<VListItemContent>
						<VCheckbox
							:model-value="modelValue || []"
							:value="otherVal.value"
							custom-value
							:label="$t('other')"
							:autofocus-custom-input="otherVal.focus"
							:disabled="disabled"
							:non-editable="nonEditable"
							@update:model-value="$emit('update:modelValue', $event)"
							@update:value="setOtherValue(otherVal.key, $event)"
							@blur:custom-input="onBlurCustomInput(otherVal)"
						/>
					</VListItemContent>
					<VListItemIcon v-if="!nonEditable">
						<VIcon v-tooltip="$t('remove_item')" name="delete" clickable @click="setOtherValue(otherVal.key, null)" />
					</VListItemIcon>
				</VListItem>

				<VListItem v-if="!nonEditable" clickable @click.stop="addOtherValue('', true)">
					<VListItemIcon><VIcon name="add" /></VListItemIcon>
					<VListItemContent>{{ $t('other') }}</VListItemContent>
				</VListItem>
			</template>
		</VList>
	</VMenu>
</template>

<style scoped lang="scss">
/*

	Available Variables:

		--v-select-font-family        [var(--theme--fonts--sans--font-family)]
		--v-select-placeholder-color  [var(--theme--foreground-subdued)]

*/

.list {
	--v-list-min-width: 10.125rem;
}

.v-input {
	--v-input-font-family: var(--v-select-font-family, var(--theme--fonts--sans--font-family));

	cursor: pointer;
}

.v-input .v-icon {
	transition: transform var(--medium) var(--transition-out);
}

.v-input .v-icon.active {
	transform: scaleY(-1);
	transition-timing-function: var(--transition-in);
}

.v-input :deep(input) {
	cursor: pointer;
}

.other-input {
	margin: 0;
	padding: 0;
	line-height: 1.2;
	background-color: transparent;
	border: none;
	border-radius: 0;
}

.inline-display {
	inline-size: max-content;
	padding-inline-end: 1rem;

	&.disabled {
		cursor: not-allowed;
	}
}

.inline-display.label {
	padding: 0.25rem 0.4375rem;
	padding-inline-end: 1.4375rem;
	color: var(--theme--foreground-subdued);
	background-color: var(--theme--form--field--input--background-subdued);
	border-radius: var(--theme--border-radius);
	transition: color var(--fast) var(--transition);

	&:hover,
	&.active {
		color: var(--foreground);
	}
}

.inline-display .v-icon {
	position: absolute;
}

.inline-display.placeholder {
	color: var(--v-select-placeholder-color, var(--theme--foreground-subdued));
}

.color-dot {
	margin-inline: 0.375rem;
}
</style>
