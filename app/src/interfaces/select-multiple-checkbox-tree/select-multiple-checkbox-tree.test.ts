import { createTestingPinia } from '@pinia/testing';
import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import SelectMultipleCheckboxTree from './select-multiple-checkbox-tree.vue';
import { Focus } from '@/__utils__/focus';
import { Tooltip } from '@/__utils__/tooltip';
import { i18n } from '@/lang';

test('clears the search with a named button', async () => {
	const wrapper = mount(SelectMultipleCheckboxTree, {
		props: { choices: Array.from({ length: 11 }, (_, i) => ({ text: `Choice ${i}`, value: i })) },
		global: {
			plugins: [i18n, createTestingPinia({ createSpy: vi.fn })],
			directives: { focus: Focus, tooltip: Tooltip },
			stubs: { VCheckboxTree: true },
		},
	});

	const input = wrapper.get<HTMLInputElement>('.search input');

	expect(wrapper.find('[aria-label="Clear Value"]').exists()).toBe(false);

	await input.setValue('Choice 1');
	await wrapper.get('button[aria-label="Clear Value"]').trigger('click');

	expect(input.element.value).toBe('');
	expect(wrapper.find('[aria-label="Clear Value"]').exists()).toBe(false);
});
