import { mount } from '@vue/test-utils';
import { expect, test } from 'vitest';
import KeepDiscardRow from './keep-discard-row.vue';
import KeepDiscardToggle from './keep-discard-toggle.vue';
import type { GlobalMountOptions } from '@/__utils__/types';
import { i18n } from '@/lang';

const global: GlobalMountOptions = {
	plugins: [i18n],
	stubs: { VIcon: true, VListItem: { template: '<li><slot /></li>' } },
};

test('labels the toggle with the title and passes the value through', async () => {
	const wrapper = mount(KeepDiscardRow, { global, props: { title: 'Archived Items', count: 3, modelValue: 'keep' } });
	const toggle = wrapper.findComponent(KeepDiscardToggle);
	const titleId = toggle.attributes('aria-labelledby');

	expect(wrapper.find(`#${CSS.escape(titleId!)}`).text()).toBe('Archived Items');
	expect(wrapper.text()).toContain('3 Items');

	await toggle.findAll('button')[1]!.trigger('click');

	expect(wrapper.emitted('update:modelValue')).toEqual([['discard']]);
});

test('disables the toggle when the group is empty', () => {
	const wrapper = mount(KeepDiscardRow, { global, props: { title: 'Archived Items', count: 0 } });

	expect(wrapper.findComponent(KeepDiscardToggle).props('disabled')).toBe(true);
	expect(wrapper.text()).toContain('No Items');
});

test('replaces the toggle with a resolve message when items are invalid', () => {
	const wrapper = mount(KeepDiscardRow, { global, props: { title: 'Drafts', count: 4, invalidCount: 2 } });

	expect(wrapper.findComponent(KeepDiscardToggle).exists()).toBe(false);
	expect(wrapper.text()).toContain('2 Invalid');
	expect(wrapper.text()).toContain('Needs to be Resolved');
});

test('only shows the open button when openable, and emits open on click', async () => {
	const openable = mount(KeepDiscardRow, { global, props: { title: 'Drafts', count: 1, openable: true } });
	const notOpenable = mount(KeepDiscardRow, { global, props: { title: 'Drafts', count: 1 } });

	expect(notOpenable.find('button.open').exists()).toBe(false);

	await openable.find('button.open').trigger('click');

	expect(openable.emitted('open')).toHaveLength(1);
});
