import { mount } from '@vue/test-utils';
import { expect, test } from 'vitest';
import { computed, defineComponent, h } from 'vue';
import InterfaceBoolean from './boolean.vue';
import { provideFormFieldAria } from '@/composables/use-form-field-aria';
import { i18n } from '@/lang';

const global = {
	plugins: [i18n],
	stubs: { VIcon: true },
};

test('renders a checkbox by default', () => {
	const wrapper = mount(InterfaceBoolean, {
		props: { value: false },
		global,
	});

	expect(wrapper.find('[role="checkbox"]').exists()).toBe(true);
	expect(wrapper.find('[role="switch"]').exists()).toBe(false);
});

test('renders a switch that emits the toggled value', async () => {
	const wrapper = mount(InterfaceBoolean, {
		props: { value: false, control: 'switch', label: 'Enable Versioning' },
		global,
	});

	const toggle = wrapper.get('[role="switch"]');

	expect(toggle.text()).toBe('Enable Versioning');

	await toggle.trigger('click');

	expect(wrapper.emitted('input')?.[0]).toEqual([true]);
});

test('shows the switch empty state for a null value and sets true on click', async () => {
	const wrapper = mount(InterfaceBoolean, {
		props: { value: null, control: 'switch' },
		global,
	});

	const toggle = wrapper.get('[role="switch"]');

	expect(toggle.classes()).toContain('indeterminate');

	await toggle.trigger('click');

	expect(wrapper.emitted('input')?.[0]).toEqual([true]);
});

test('is named by the field label followed by its own label', () => {
	const Field = defineComponent({
		setup() {
			provideFormFieldAria(computed(() => ({ label: 'Featured', labelledby: 'label-1' })));
			return () => h(InterfaceBoolean, { value: false, control: 'switch' });
		},
	});

	const toggle = mount(Field, { global }).get('[role="switch"]');

	expect(toggle.attributes('aria-labelledby')).toBe(`label-1 ${toggle.attributes('id')}`);
});
