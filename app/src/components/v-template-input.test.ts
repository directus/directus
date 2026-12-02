import { mount } from '@vue/test-utils';
import { describe, expect, test } from 'vitest';
import VTemplateInput from './v-template-input.vue';

const mentionId = '6f1d3a1e-4c2b-4d5e-8f9a-0b1c2d3e4f5a';

const baseProps = {
	captureGroup: '(@[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12})',
	triggerCharacter: '@',
	items: { [mentionId]: 'Jane Doe' },
};

describe('v-template-input', () => {
	test('renders HTML in the model value as text, not elements', () => {
		const modelValue = '<form action=a><input type=password name=pass><button>submit</button></form>';

		const wrapper = mount(VTemplateInput, { props: { ...baseProps, modelValue } });

		expect(wrapper.find('form').exists()).toBe(false);
		expect(wrapper.find('input').exists()).toBe(false);
		expect(wrapper.find('button').exists()).toBe(false);
		expect(wrapper.element.textContent).toBe(modelValue);
	});

	test('renders mentions as preview marks', () => {
		const wrapper = mount(VTemplateInput, { props: { ...baseProps, modelValue: `hi @${mentionId}` } });

		const mark = wrapper.find('mark.preview');

		expect(mark.exists()).toBe(true);
		expect(mark.attributes('data-preview')).toBe('Jane Doe');
	});

	test('keeps HTML in a mention preview inside the data-preview attribute', () => {
		const name = '"><img src=x onerror=alert(1)> & <b>bold</b>';

		const wrapper = mount(VTemplateInput, {
			props: { ...baseProps, items: { [mentionId]: name }, modelValue: `hi @${mentionId}` },
		});

		expect(wrapper.find('img').exists()).toBe(false);
		expect(wrapper.find('b').exists()).toBe(false);
		expect(wrapper.findAll('mark.preview')).toHaveLength(1);
		expect(wrapper.find('mark.preview').attributes('data-preview')).toBe(name);
	});
});
