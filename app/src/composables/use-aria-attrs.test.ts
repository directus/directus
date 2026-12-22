import { mount } from '@vue/test-utils';
import { describe, expect, test } from 'vitest';
import { defineComponent, h } from 'vue';
import { useAriaAttrs } from './use-aria-attrs';

const Control = defineComponent({
	inheritAttrs: false,
	setup() {
		const { ariaAttrs, rootAttrs } = useAriaAttrs();
		return () => h('div', rootAttrs.value, [h('input', ariaAttrs.value)]);
	},
});

describe('useAriaAttrs', () => {
	test('should put aria attributes on the control and the other attributes on the root', () => {
		const wrapper = mount(Control, {
			attrs: { 'aria-label': 'Title', 'aria-required': 'true', class: 'full', 'data-test': 'control' },
		});

		const input = wrapper.find('input');

		expect(input.attributes()).toEqual({ 'aria-label': 'Title', 'aria-required': 'true' });
		expect(wrapper.attributes()).toEqual({ class: 'full', 'data-test': 'control' });
	});

	test('should return no attributes when none are passed', () => {
		const wrapper = mount(Control);

		expect(wrapper.attributes()).toEqual({});
		expect(wrapper.find('input').attributes()).toEqual({});
	});

	test('should update when the attributes change', async () => {
		const Parent = defineComponent({
			props: { label: { type: String, required: true } },
			setup(props) {
				return () => h(Control, { 'aria-label': props.label, id: props.label.toLowerCase() });
			},
		});

		const wrapper = mount(Parent, { props: { label: 'Title' } });

		await wrapper.setProps({ label: 'Subtitle' });

		expect(wrapper.find('input').attributes()).toEqual({ 'aria-label': 'Subtitle' });
		expect(wrapper.attributes()).toEqual({ id: 'subtitle' });
	});
});
