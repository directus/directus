import { createTestingPinia } from '@pinia/testing';
import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import { h } from 'vue';
import VListGroup from './v-list-group.vue';
import VList from './v-list.vue';
import { generateRouter } from '@/__utils__/router';
import { i18n } from '@/lang';

test.each(['before', 'after'] as const)('names the %s arrow after the action it performs', async (arrowPlacement) => {
	const wrapper = mount(VList, {
		props: { mandatory: false },
		slots: {
			default: () =>
				h(
					VListGroup,
					{ arrowPlacement, clickable: true },
					{ activator: () => 'Group', default: () => h('li', { class: 'child' }) },
				),
		},
		global: { plugins: [i18n, createTestingPinia({ createSpy: vi.fn }), generateRouter()] },
	});

	const arrow = wrapper.get('.activator-icon button');

	expect(arrow.attributes('aria-label')).toBe('Expand group');
	expect(arrow.attributes('aria-expanded')).toBe('false');
	expect(wrapper.find('.child').exists()).toBe(false);

	await arrow.trigger('click');

	expect(arrow.attributes('aria-label')).toBe('Collapse group');
	expect(arrow.attributes('aria-expanded')).toBe('true');
	expect(wrapper.find('.child').exists()).toBe(true);
});
