import type { CollectionMeta } from '@directus/types';
import { mount } from '@vue/test-utils';
import { expect, test } from 'vitest';
import type { CollectionTree } from '../collections.vue';
import CollectionItem from './CollectionItem.vue';
import { Tooltip } from '@/__utils__/tooltip';
import VListItem from '@/components/v-list-item.vue';
import type { Collection } from '@/types/collections';

function mountRow(collection: string, meta: Partial<CollectionMeta>) {
	const item = {
		collection,
		meta: meta as CollectionMeta,
		schema: { name: collection },
		name: collection,
		icon: 'database',
		type: 'table',
	} as Collection;

	const wrapper = mount(CollectionItem, {
		props: {
			collection: item,
			collections: [item],
			isCollapsed: true,
			visibilityTree: { visible: true } as CollectionTree,
		},
		global: { stubs: ['v-list-item'], directives: { tooltip: Tooltip } },
	});

	return wrapper.findComponent(VListItem);
}

test('links a system collection without a status to its fields page', () => {
	const row = mountRow('directus_users', {});

	expect(row.props('to')).toBe('/settings/data-model/directus_users');
	expect(row.classes()).not.toContain('deactivated');
});

test('shows an inactive collection as deactivated without a link', () => {
	const row = mountRow('articles', { status: 'inactive' });

	expect(row.props('clickable')).toBe(false);
	expect(row.classes()).toContain('deactivated');
});
