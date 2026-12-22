import { createTestingPinia } from '@pinia/testing';
import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import ItemPreview from './item-preview.vue';
import { Tooltip } from '@/__utils__/tooltip';
import type { RelationO2M } from '@/composables/use-relation-o2m';
import { i18n } from '@/lang';

test('names the chevron after the action it performs', async () => {
	const wrapper = mount(ItemPreview, {
		props: {
			collection: 'pages',
			template: '{{ id }}',
			item: { id: 1 },
			edits: {},
			relationInfo: {
				relatedPrimaryKeyField: { field: 'id' },
				reverseJunctionField: { field: 'parent' },
			} as RelationO2M,
			deleted: false,
			isLocalItem: false,
		},
		global: {
			plugins: [i18n, createTestingPinia({ createSpy: vi.fn })],
			directives: { tooltip: Tooltip },
			stubs: { RenderTemplate: true, DrawerItem: true, VRemove: true },
		},
	});

	const chevron = wrapper.get('button.chevron');

	expect(chevron.attributes('aria-label')).toBe('Expand');
	expect(chevron.attributes('aria-expanded')).toBe('false');

	await chevron.trigger('click');
	expect(wrapper.emitted('update:open')).toEqual([[true]]);

	await wrapper.setProps({ open: true });

	expect(chevron.attributes('aria-label')).toBe('Collapse');
	expect(chevron.attributes('aria-expanded')).toBe('true');
});
