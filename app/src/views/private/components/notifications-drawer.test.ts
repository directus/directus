import { useAppStore } from '@directus/stores';
import { createTestingPinia } from '@pinia/testing';
import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import { ref } from 'vue';
import NotificationsDrawer from './notifications-drawer.vue';
import { generateRouter } from '@/__utils__/router';
import type { GlobalMountOptions } from '@/__utils__/types';
import { i18n } from '@/lang';

vi.mock('@/api', () => ({ default: { get: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));

vi.mock('@directus/composables', async (importOriginal) => ({
	...(await importOriginal<typeof import('@directus/composables')>()),
	useItems: () => ({
		items: ref([{ id: 1, subject: 'You were mentioned', message: null, collection: null, item: null }]),
		loading: ref(false),
		totalPages: ref(1),
		totalCount: ref(1),
		itemCount: ref(1),
		getItems: vi.fn(),
		getItemCount: vi.fn(),
		getTotalCount: vi.fn(),
	}),
}));

const slotStub = { template: '<div><slot /></div>' };

test('names each notification checkbox after its subject', () => {
	const pinia = createTestingPinia({
		createSpy: vi.fn,
		initialState: { userStore: { currentUser: { id: 'user-1' } } },
	});

	useAppStore().notificationsDrawerOpen = true;

	const global: GlobalMountOptions = {
		stubs: { VDrawer: slotStub, VList: slotStub, VListItem: slotStub },
		directives: { tooltip: () => undefined, md: () => undefined },
		plugins: [i18n, pinia, generateRouter()],
	};

	const wrapper = mount(NotificationsDrawer, { shallow: true, global });

	expect(wrapper.get('.header v-checkbox-stub').attributes('aria-label')).toBe('You were mentioned');
});
