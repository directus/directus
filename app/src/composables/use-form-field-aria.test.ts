import { mount } from '@vue/test-utils';
import { describe, expect, test } from 'vitest';
import { computed, defineComponent, h, type PropType } from 'vue';
import { clearFormFieldAria, type FormFieldAria, provideFormFieldAria } from './use-form-field-aria';
import { Focus } from '@/__utils__/focus';
import { Tooltip } from '@/__utils__/tooltip';
import VInput from '@/components/v-input.vue';
import VSlider from '@/components/v-slider.vue';
import VTextarea from '@/components/v-textarea.vue';
import { i18n } from '@/lang';

const Overlay = defineComponent({
	setup(_, { slots }) {
		clearFormFieldAria();
		return () => slots.default?.();
	},
});

const Field = defineComponent({
	props: {
		aria: { type: Object as PropType<FormFieldAria>, required: true },
	},
	setup(props, { slots }) {
		provideFormFieldAria(computed(() => props.aria));
		return () => slots.default?.();
	},
});

function mountInField(aria: FormFieldAria, slot: () => unknown) {
	return mount(Field, {
		props: { aria },
		slots: { default: slot },
		global: {
			stubs: ['v-icon'],
			plugins: [i18n],
			directives: { focus: Focus, tooltip: Tooltip },
		},
	});
}

describe('useFormFieldAria', () => {
	test('names the input by the field label and exposes note and required state', () => {
		const wrapper = mountInField({ label: 'Title', labelledby: 'label-1', describedby: 'note-1', required: true }, () =>
			h(VInput),
		);

		const input = wrapper.get('input');

		expect(input.attributes('aria-labelledby')).toBe('label-1');
		expect(input.attributes('aria-label')).toBeUndefined();
		expect(input.attributes('aria-describedby')).toBe('note-1');
		expect(input.attributes('aria-required')).toBe('true');
	});

	test('falls back to the field name when the label is hidden', () => {
		const wrapper = mountInField({ label: 'Title' }, () => h(VInput));

		const input = wrapper.get('input');

		expect(input.attributes('aria-label')).toBe('Title');
		expect(input.attributes('aria-labelledby')).toBeUndefined();
		expect(input.attributes('aria-required')).toBeUndefined();
	});

	test('keeps the name that the input sets for itself', () => {
		const wrapper = mountInField({ label: 'Title', labelledby: 'label-1' }, () =>
			h(VInput, { 'aria-label': 'Search' }),
		);

		const input = wrapper.get('input');

		expect(input.attributes('aria-label')).toBe('Search');
		expect(input.attributes('aria-labelledby')).toBeUndefined();
	});

	test('applies to textarea and slider', () => {
		const wrapper = mountInField({ label: 'Title', labelledby: 'label-1' }, () => [h(VTextarea), h(VSlider)]);

		expect(wrapper.get('textarea').attributes('aria-labelledby')).toBe('label-1');
		expect(wrapper.get('input[type="range"]').attributes('aria-labelledby')).toBe('label-1');
	});

	test('does not name inputs inside an overlay that the field opens', () => {
		const wrapper = mountInField({ label: 'Title', labelledby: 'label-1' }, () => h(Overlay, () => h(VInput)));

		expect(wrapper.get('input').attributes('aria-labelledby')).toBeUndefined();
	});

	test('adds nothing outside a form field', () => {
		const wrapper = mount(VInput, {
			global: { stubs: ['v-icon'], plugins: [i18n], directives: { focus: Focus, tooltip: Tooltip } },
		});

		expect(wrapper.get('input').attributes('aria-labelledby')).toBeUndefined();
		expect(wrapper.get('input').attributes('aria-required')).toBeUndefined();
	});
});
