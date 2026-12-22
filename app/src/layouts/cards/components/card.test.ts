import { createTestingPinia } from '@pinia/testing';
import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import Card from './card.vue';
import { i18n } from '@/lang';

function mountCard(modelValue: number[]) {
	return mount(Card, {
		props: { itemKey: 'id', item: { id: 1 }, modelValue },
		global: { plugins: [i18n, createTestingPinia({ createSpy: vi.fn })] },
	});
}

test('exposes the selection state on the selector button', async () => {
	const wrapper = mountCard([]);
	const selector = wrapper.get('button.selector');

	expect(selector.attributes('aria-label')).toBe('Select Item');
	expect(selector.attributes('aria-pressed')).toBe('false');

	await wrapper.setProps({ modelValue: [1] });

	expect(selector.attributes('aria-label')).toBe('Select Item');
	expect(selector.attributes('aria-pressed')).toBe('true');
});

test.each([
	{ action: 'adds', modelValue: [2], expected: [2, 1] },
	{ action: 'removes', modelValue: [1, 2], expected: [2] },
])('$action the item when the selector is clicked', async ({ modelValue, expected }) => {
	const wrapper = mountCard(modelValue);

	await wrapper.get('button.selector').trigger('click');

	expect(wrapper.emitted('update:modelValue')).toEqual([[expected]]);
	expect(wrapper.emitted('click')).toBeUndefined();
});
