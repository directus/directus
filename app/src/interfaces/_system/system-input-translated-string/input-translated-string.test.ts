import { createTestingPinia } from '@pinia/testing';
import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import { computed, defineComponent, h } from 'vue';
import InputTranslatedString from './input-translated-string.vue';
import type { FormFieldAria } from '@/composables/use-form-field-aria';
import { provideFormFieldAria } from '@/composables/use-form-field-aria';
import { i18n } from '@/lang';

vi.mock('@/utils/fetch-all', () => ({ fetchAll: vi.fn().mockResolvedValue([]) }));

function mountInField(aria: FormFieldAria) {
	const Field = defineComponent({
		setup() {
			provideFormFieldAria(computed(() => aria));
			return () => h(InputTranslatedString, { value: '$t:greeting' });
		},
	});

	return mount(Field, {
		global: {
			plugins: [i18n, createTestingPinia({ createSpy: vi.fn })],
			stubs: {
				VIcon: true,
				VMenu: { template: '<div><slot name="activator" :toggle="() => {}" :active="false" /></div>' },
				DrawerItem: true,
			},
		},
	});
}

test('names the selected translation by the field label followed by the translation key', () => {
	const button = mountInField({ label: 'Title', labelledby: 'label-1' }).get('button.selected-translation');

	expect(button.text()).toBe('greeting');
	expect(button.attributes('aria-labelledby')).toBe(`label-1 ${button.attributes('id')}`);
	expect(button.attributes('aria-label')).toBeUndefined();
});

test('keeps the translation key in the name when the field has only a text label', () => {
	const button = mountInField({ label: 'Title' }).get('button.selected-translation');

	expect(button.attributes('aria-label')).toBe('Title greeting');
});
