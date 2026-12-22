import { createTestingPinia } from '@pinia/testing';
import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import FileLightbox from './file-lightbox.vue';
import { generateRouter } from '@/__utils__/router';
import { i18n } from '@/lang';

test('closes with a named button', async () => {
	const wrapper = mount(FileLightbox, {
		props: { modelValue: true, file: { id: '1', type: 'image/png' } as any },
		global: {
			plugins: [i18n, createTestingPinia({ createSpy: vi.fn }), generateRouter()],
			stubs: { VDialog: { template: '<div><slot /></div>' }, FilePreview: true },
		},
	});

	await wrapper.get('button[aria-label="Close"]').trigger('click');

	expect(wrapper.emitted('update:modelValue')).toEqual([[false]]);
});
