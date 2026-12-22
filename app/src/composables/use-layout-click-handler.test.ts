import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import { useLayoutClickHandler } from './use-layout-click-handler';

const push = vi.fn();

vi.mock('vue-router', () => ({
	useRouter: () => ({ push, resolve: vi.fn() }),
}));

const event = new MouseEvent('click');

function setup(versionKey: string | null) {
	return useLayoutClickHandler({
		props: { collection: 'products', selectMode: false, readonly: false },
		selection: ref([]),
		primaryKeyField: ref({ field: 'sku' } as any),
		versionKey: ref(versionKey),
	});
}

beforeEach(() => {
	push.mockClear();
});

describe('useLayoutClickHandler', () => {
	test('should open an item-less draft with a manually entered primary key as a new item', () => {
		const { onClick } = setup('draft');

		onClick({ item: { sku: 'sku-1', $meta: { version_id: 'version-id', itemless: true } }, event });

		expect(push).toHaveBeenCalledWith('/content/products/+?version=draft&versionId=version-id');
	});

	test('should open an item-less draft without a primary key as a new item', () => {
		const { onClick } = setup('draft');

		onClick({ item: { sku: null, $meta: { version_id: 'version-id' } }, event });

		expect(push).toHaveBeenCalledWith('/content/products/+?version=draft&versionId=version-id');
	});

	test('should open the draft of an existing item by its primary key', () => {
		const { onClick } = setup('draft');

		onClick({ item: { sku: 'sku-1', $meta: { version_id: 'version-id' } }, event });

		expect(push).toHaveBeenCalledWith('/content/products/sku-1?version=draft');
	});
});
