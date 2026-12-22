import { mount } from '@vue/test-utils';
import { afterEach, expect, test } from 'vitest';
import KeepDiscardToggle from './keep-discard-toggle.vue';
import type { KeepDiscardValue } from './types';
import type { GlobalMountOptions } from '@/__utils__/types';
import { i18n } from '@/lang';

const global: GlobalMountOptions = { plugins: [i18n] };

afterEach(() => {
	document.body.innerHTML = '';
});

function checked(wrapper: ReturnType<typeof mount>) {
	return wrapper.findAll('button').map((button) => button.attributes('aria-checked'));
}

test('selecting Discard emits the new value and moves the checked state', async () => {
	const wrapper = mount(KeepDiscardToggle, {
		global,
		props: {
			modelValue: 'keep' as KeepDiscardValue,
			'onUpdate:modelValue': (value: KeepDiscardValue) => wrapper.setProps({ modelValue: value }),
		},
	});

	expect(checked(wrapper)).toEqual(['true', 'false']);

	await wrapper.findAll('button')[1]!.trigger('click');

	expect(wrapper.emitted('update:modelValue')).toEqual([['discard']]);
	expect(checked(wrapper)).toEqual(['false', 'true']);
});

test('clicking the selected option emits nothing', async () => {
	const wrapper = mount(KeepDiscardToggle, { global, props: { modelValue: 'keep' } });

	await wrapper.findAll('button')[0]!.trigger('click');

	expect(wrapper.emitted('update:modelValue')).toBeUndefined();
});

test('disabled shows no selection and ignores clicks', async () => {
	const wrapper = mount(KeepDiscardToggle, { global, props: { modelValue: 'keep', disabled: true } });
	const buttons = wrapper.findAll('button');

	expect(buttons.every((button) => button.attributes('disabled') !== undefined)).toBe(true);
	expect(checked(wrapper)).toEqual(['false', 'false']);
	expect(buttons.some((button) => button.classes('selected'))).toBe(false);

	await buttons[1]!.trigger('click');

	expect(wrapper.emitted('update:modelValue')).toBeUndefined();
});

test('an arrow key moves focus to the other option without changing the value', async () => {
	const wrapper = mount(KeepDiscardToggle, { global, props: { modelValue: 'keep' }, attachTo: document.body });
	const [keep, discard] = wrapper.findAll('button');

	(keep!.element as HTMLElement).focus();
	await keep!.trigger('keydown', { key: 'ArrowRight' });

	expect(document.activeElement).toBe(discard!.element);
	expect(wrapper.emitted('update:modelValue')).toBeUndefined();

	await discard!.trigger('keydown', { key: 'ArrowUp' });

	expect(document.activeElement).toBe(keep!.element);
});

test('other keys keep their default behavior', () => {
	const wrapper = mount(KeepDiscardToggle, { global, props: { modelValue: 'keep' }, attachTo: document.body });
	const keep = wrapper.findAll('button')[0]!.element as HTMLElement;
	const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });

	keep.focus();
	keep.dispatchEvent(event);

	expect(event.defaultPrevented).toBe(false);
	expect(document.activeElement).toBe(keep);
});
