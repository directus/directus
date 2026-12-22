import { mount } from '@vue/test-utils';
import { expect, test } from 'vitest';
import { h } from 'vue';
import VCheckbox from './v-checkbox.vue';
import type { GlobalMountOptions } from '@/__utils__/types';

const global: GlobalMountOptions = {
	stubs: ['v-icon'],
};

test('Mount component', () => {
	expect(VCheckbox).toBeTruthy();

	const wrapper = mount(VCheckbox, {
		slots: {
			default: h('div', 'Hi'),
		},
		global,
	});

	expect(wrapper.html()).toMatchSnapshot();
});

test('modelValue prop', async () => {
	const wrapper = mount(VCheckbox, {
		props: {
			modelValue: true,
		},
		global,
	});

	expect(wrapper.attributes('aria-checked')).toBe('true');
	expect(wrapper.attributes('aria-pressed')).toBeUndefined();

	await wrapper.get('.checkbox').trigger('click');

	expect(wrapper.emitted()['update:modelValue']?.[0]).toEqual([false]);
});

test('value prop', async () => {
	const wrapper = mount(VCheckbox, {
		props: {
			value: 'test',
			modelValue: ['test', 'test2'],
		},
		global,
	});

	expect(wrapper.attributes('aria-checked')).toBe('true');

	await wrapper.get('.checkbox').trigger('click');

	expect(wrapper.emitted()['update:modelValue']?.[0]).toEqual([['test2']]);
});

test('label prop', async () => {
	const wrapper = mount(VCheckbox, {
		props: {
			label: 'my label',
		},
		global,
	});

	expect(wrapper.html()).toContain('my label');
});

test('customValue prop', async () => {
	const wrapper = mount(VCheckbox, {
		props: {
			customValue: true,
			label: 'Other',
			modelValue: [],
		},
		global,
	});

	expect(wrapper.attributes('role')).toBeUndefined();

	const checkbox = wrapper.get('[role="checkbox"]');

	expect(checkbox.classes()).toContain('checkbox');
	expect(checkbox.attributes('aria-checked')).toBe('false');
	expect(checkbox.attributes('aria-label')).toBe('Other');
	expect(checkbox.attributes('aria-hidden')).toBeUndefined();

	wrapper.find('input').setValue('my custom value');

	expect(wrapper.emitted()['update:value']?.[0]).toEqual(['my custom value']);
});

test('disabled prop', async () => {
	const wrapper = mount(VCheckbox, {
		props: {
			disabled: true,
			modelValue: true,
		},
		global,
	});

	await wrapper.get('.checkbox').trigger('click');

	expect(wrapper.emitted()['update:modelValue']).not.toBeDefined();
});

test('aria-checked state', async () => {
	const wrapper = mount(VCheckbox, {
		props: {
			modelValue: false,
		},
		global,
	});

	expect(wrapper.attributes('aria-checked')).toBe('false');

	await wrapper.setProps({ modelValue: true });

	expect(wrapper.attributes('aria-checked')).toBe('true');

	await wrapper.setProps({ indeterminate: true });

	expect(wrapper.attributes('aria-checked')).toBe('mixed');

	await wrapper.setProps({ indeterminate: false, modelValue: null });

	expect(wrapper.attributes('aria-checked')).toBe('mixed');
});

test('aria-checked does not depend on the icon names', () => {
	const wrapper = mount(VCheckbox, {
		props: {
			modelValue: false,
			iconOff: 'remove',
			iconIndeterminate: 'remove',
		},
		global,
	});

	expect(wrapper.attributes('aria-checked')).toBe('false');
});

test('hides the icon from the accessible name', () => {
	const wrapper = mount(VCheckbox, {
		props: {
			label: 'my label',
		},
		global,
	});

	expect(wrapper.get('.checkbox').attributes('aria-hidden')).toBe('true');
});
