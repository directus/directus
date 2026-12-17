import { mount } from '@vue/test-utils';
import { describe, expect, test } from 'vitest';
import { computed, defineComponent, h, nextTick, type PropType } from 'vue';
import {
	type FormFieldAria,
	isolateFormFieldAria,
	provideFormFieldAria,
	useFormFieldAria,
	useFormFieldGroupAria,
} from './use-form-field-aria';

const Wrapper = defineComponent({
	setup(_, { slots }) {
		const groupAria = useFormFieldGroupAria();
		return () => h('div', { class: 'wrapper', ...groupAria.value }, slots.default?.());
	},
});

const Field = defineComponent({
	props: {
		aria: { type: Object as PropType<FormFieldAria>, required: true },
	},
	setup(props, { slots }) {
		provideFormFieldAria(computed(() => props.aria));
		return () => h(Wrapper, null, slots.default);
	},
});

const Control = defineComponent({
	props: {
		required: { type: Boolean, default: true },
		rendered: { type: Boolean, default: true },
	},
	setup(props) {
		const fieldAria = useFormFieldAria({ required: props.required, rendered: () => props.rendered });
		return () => (props.rendered ? h('input', fieldAria.value) : h('button'));
	},
});

const Isolated = defineComponent({
	setup(_, { slots }) {
		isolateFormFieldAria();
		return () => slots.default?.();
	},
});

const aria: FormFieldAria = { label: 'Title', labelledby: 'label-1', describedby: 'note-1', required: true };

describe('useFormFieldAria', () => {
	test('names the control by the field label and exposes note and required state', () => {
		const wrapper = mount(Field, { props: { aria }, slots: { default: () => h(Control) } });

		expect(wrapper.get('input').attributes()).toEqual({
			'aria-labelledby': 'label-1',
			'aria-describedby': 'note-1',
			'aria-required': 'true',
		});
	});

	test('falls back to the field name when the label is hidden', () => {
		const wrapper = mount(Field, { props: { aria: { label: 'Title' } }, slots: { default: () => h(Control) } });

		expect(wrapper.get('input').attributes()).toEqual({ 'aria-label': 'Title' });
	});

	test('omits aria-required on request', () => {
		const wrapper = mount(Field, { props: { aria }, slots: { default: () => h(Control, { required: false }) } });

		expect(wrapper.get('input').attributes('aria-required')).toBeUndefined();
	});

	test('adds nothing outside a form field', () => {
		const wrapper = mount(Control);

		expect(wrapper.get('input').attributes()).toEqual({});
	});

	test('adds nothing to an interface embedded as a sub-control', () => {
		const wrapper = mount(Field, { props: { aria }, slots: { default: () => h(Isolated, () => h(Control)) } });

		expect(wrapper.get('input').attributes()).toEqual({});
		expect(wrapper.get('.wrapper').attributes('role')).toBe('group');
	});
});

describe('useFormFieldGroupAria', () => {
	test('labels the wrapper as a group when no control takes the field label', () => {
		const wrapper = mount(Field, { props: { aria }, slots: { default: () => [h('input'), h('input')] } });

		expect(wrapper.get('.wrapper').attributes()).toMatchObject({
			role: 'group',
			'aria-labelledby': 'label-1',
			'aria-describedby': 'note-1',
		});
	});

	test('leaves the wrapper alone while a control takes the field label', async () => {
		const wrapper = mount(Field, { props: { aria }, slots: { default: () => h(Control) } });
		await nextTick();

		expect(wrapper.get('.wrapper').attributes('role')).toBeUndefined();
		expect(wrapper.get('.wrapper').attributes('aria-labelledby')).toBeUndefined();
	});

	test('labels the wrapper again after the control unmounts', async () => {
		const wrapper = mount(
			defineComponent({
				props: { show: Boolean },
				setup(props) {
					return () => h(Field, { aria }, () => (props.show ? h(Control) : null));
				},
			}),
			{ props: { show: true } },
		);

		await nextTick();
		expect(wrapper.get('.wrapper').attributes('role')).toBeUndefined();

		await wrapper.setProps({ show: false });
		await nextTick();

		expect(wrapper.get('.wrapper').attributes('role')).toBe('group');
	});

	test('labels the wrapper while the control is not rendered', async () => {
		const wrapper = mount(
			defineComponent({
				props: { rendered: Boolean },
				setup(props) {
					return () => h(Field, { aria }, () => h(Control, { rendered: props.rendered }));
				},
			}),
			{ props: { rendered: false } },
		);

		await nextTick();
		expect(wrapper.get('.wrapper').attributes('role')).toBe('group');

		await wrapper.setProps({ rendered: true });
		await nextTick();
		expect(wrapper.get('.wrapper').attributes('role')).toBeUndefined();

		await wrapper.setProps({ rendered: false });
		await nextTick();
		expect(wrapper.get('.wrapper').attributes('role')).toBe('group');
	});

	test('adds no group when the field label is hidden', () => {
		const wrapper = mount(Field, { props: { aria: { label: 'Title' } }, slots: { default: () => h('input') } });

		expect(wrapper.get('.wrapper').attributes('role')).toBeUndefined();
	});
});
