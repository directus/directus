import type { Collection } from '@directus/types';
import { createTestingPinia } from '@pinia/testing';
import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import PermissionsToggle from './permissions-toggle.vue';
import type { GlobalMountOptions } from '@/__utils__/types';

const tooltip = {
	mounted(el: HTMLElement, { value }: { value: string }) {
		el.dataset.tooltip = value;
	},
};

const global: GlobalMountOptions = {
	plugins: [createTestingPinia({ createSpy: vi.fn })],
	directives: { tooltip },
	mocks: { $t: (key: string, params?: Record<string, string>) => (params ? `${key}:${params.collection}` : key) },
	stubs: {
		'v-chip': {
			props: { disabled: Boolean },
			template: '<span class="chip" :data-disabled="disabled"><slot /></span>',
		},
		'v-menu': true,
	},
};

const collection = { collection: 'directus_extensions' } as Collection;

test('renders a disabled chip with an explanatory tooltip when disabled', () => {
	const wrapper = mount(PermissionsToggle, { props: { collection, action: 'create', disabled: true }, global });

	expect(wrapper.find('.chip').attributes('data-disabled')).toBe('true');
	expect(wrapper.element.dataset['tooltip']).toBe('hardcoded_admin_only_action_note:directus_extensions');
});

test('renders the editable menu when not disabled', () => {
	const wrapper = mount(PermissionsToggle, { props: { collection, action: 'create' }, global });

	expect(wrapper.find('.chip').exists()).toBe(false);
	expect(wrapper.findComponent({ name: 'v-menu' }).exists()).toBe(true);
});
