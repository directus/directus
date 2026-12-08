import type { Collection, Permission } from '@directus/types';
import { createTestingPinia } from '@pinia/testing';
import { mount } from '@vue/test-utils';
import { beforeEach, expect, test, vi } from 'vitest';
import PermissionsToggle from './permissions-toggle.vue';
import type { GlobalMountOptions } from '@/__utils__/types';
import { isAdminOnlyAction } from '@/app-permissions.js';

vi.mock('@/app-permissions.js', () => ({ isAdminOnlyAction: vi.fn() }));

const tooltip = {
	mounted(el: HTMLElement, { value }: { value: string }) {
		el.dataset.tooltip = value;
	},
};

const passthrough = { template: '<div><slot /></div>' };

const global: GlobalMountOptions = {
	plugins: [createTestingPinia({ createSpy: vi.fn })],
	directives: { tooltip },
	mocks: { $t: (key: string) => key },
	stubs: {
		'v-chip': {
			props: { disabled: Boolean },
			template: '<span class="chip" :data-disabled="disabled"><slot /></span>',
		},
		'v-menu': {
			template: '<div class="menu"><slot name="activator" :toggle="() => {}" :active="false" /><slot /></div>',
		},
		'v-list-item': { template: '<div class="list-item"><slot /></div>' },
		'v-list': passthrough,
		'v-list-item-icon': passthrough,
		'v-list-item-content': passthrough,
		'v-icon': true,
		'v-divider': true,
		'v-progress-circular': true,
		'license-upgrade-modal': true,
	},
};

const collection = { collection: 'directus_extensions' } as Collection;
const permission = { collection: 'directus_extensions', action: 'create', fields: ['*'] } as Permission;

beforeEach(() => {
	vi.mocked(isAdminOnlyAction).mockReturnValue(false);
});

test('renders a disabled chip with an explanatory tooltip for an admin-only action without a permission', () => {
	vi.mocked(isAdminOnlyAction).mockReturnValue(true);

	const wrapper = mount(PermissionsToggle, { props: { collection, action: 'create' }, global });

	expect(wrapper.find('.chip').attributes('data-disabled')).toBe('true');
	expect(wrapper.find('.menu').exists()).toBe(false);
	expect(wrapper.element.dataset['tooltip']).toBe('admin_only_action');
});

test('only offers clearing a stored permission on an admin-only action', () => {
	vi.mocked(isAdminOnlyAction).mockReturnValue(true);

	const wrapper = mount(PermissionsToggle, { props: { collection, action: 'create', permission }, global });

	expect(wrapper.find('.chip').attributes('data-disabled')).toBe('false');
	expect(wrapper.findAll('.list-item').map((item) => item.text())).toEqual(['no_access']);
	expect(wrapper.element.dataset['tooltip']).toBe('admin_only_action');
});

test('offers every access level for an action that is not admin-only', () => {
	const wrapper = mount(PermissionsToggle, { props: { collection, action: 'read' }, global });

	expect(wrapper.findAll('.list-item').map((item) => item.text())).toEqual(['all_access', 'no_access', 'use_custom']);
});
