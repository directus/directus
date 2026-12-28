import { Width } from '@directus/system-data';
import { createTestingPinia } from '@pinia/testing';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClickOutside } from '@/__utils__/click-outside';
import { Md } from '@/__utils__/md';
import { Tooltip } from '@/__utils__/tooltip';
import FormField from '@/components/v-form/components/form-field.vue';
import VMenu from '@/components/v-menu.vue';
import InterfaceInput from '@/interfaces/input/input.vue';
import { i18n } from '@/lang';

const { collectionInactive, fieldInterface } = vi.hoisted(() => ({
	collectionInactive: { value: false },
	fieldInterface: { value: {} as { relational?: boolean } },
}));

vi.mock('@/utils/collection-status', () => ({
	isFieldCollectionInactive: () => collectionInactive.value,
}));

vi.mock('@/composables/use-extension', () => ({
	useExtension: () => fieldInterface,
}));

beforeEach(() => {
	for (const id of ['menu-outlet', 'dialog-outlet']) {
		if (!document.getElementById(id)) {
			const el = document.createElement('div');
			el.id = id;
			document.body.appendChild(el);
		}
	}
});

afterEach(() => {
	for (const id of ['menu-outlet', 'dialog-outlet']) {
		const el = document.getElementById(id);
		if (el) el.remove();
	}
});

const baseField = {
	field: 'test',
	name: 'Test Field',
	collection: 'test_collection',
	meta: {
		width: 'full' as Width,
		readonly: false,
		hideLabel: false,
		special: [],
		note: '',
		validation_message: '',
		validation: undefined,
	},
	schema: {
		default_value: undefined,
	},
};

const global = {
	components: { VMenu },
	plugins: [
		i18n,
		createTestingPinia({
			createSpy: vi.fn,
		}),
	],
	directives: {
		'click-outside': ClickOutside,
		md: Md,
		tooltip: Tooltip,
	},
};

describe('FormField', () => {
	it('gives the label and the note an id and hides the required star from assistive technology', () => {
		const wrapper = mount(FormField, {
			props: {
				field: { ...baseField, meta: { ...baseField.meta, interface: 'input', note: 'A note', required: true } },
			},
			global,
		});

		const labelId = wrapper.get('.field-label .v-text-overflow').attributes('id');
		const noteId = wrapper.get('small.type-note').attributes('id');

		expect(labelId).toBeTruthy();
		expect(noteId).toBeTruthy();
		expect(noteId).not.toBe(labelId);
		expect(wrapper.get('.field-label .required').attributes('aria-hidden')).toBe('true');
	});

	it('gives the field menu button its own name', () => {
		const wrapper = mount(FormField, { props: { field: baseField }, global });

		expect(wrapper.get('button.field-name').attributes('aria-label')).toBe('Field options for Test Field');
	});

	it('names the input by the field label and describes it by the note', async () => {
		const wrapper = mount(FormField, {
			props: {
				field: { ...baseField, meta: { ...baseField.meta, interface: 'input', note: 'A note', required: true } },
			},
			global: { ...global, components: { ...global.components, InterfaceInput } },
		});

		await wrapper.vm.$nextTick();

		const input = wrapper.get('.interface input');

		expect(input.attributes('aria-labelledby')).toBe(wrapper.get('.field-label .v-text-overflow').attributes('id'));
		expect(input.attributes('aria-describedby')).toBe(wrapper.get('small.type-note').attributes('id'));
		expect(input.attributes('aria-required')).toBe('true');
		expect(wrapper.get('.interface').attributes('role')).toBeUndefined();
	});

	it('labels the interface wrapper as a group when the interface names no control', async () => {
		const InterfaceCustom = { template: '<div><input /><input /></div>' };

		const wrapper = mount(FormField, {
			props: { field: { ...baseField, meta: { ...baseField.meta, interface: 'custom' } } },
			global: { ...global, components: { ...global.components, InterfaceCustom } },
		});

		await wrapper.vm.$nextTick();

		const group = wrapper.get('.interface');

		expect(group.attributes('role')).toBe('group');
		expect(group.attributes('aria-labelledby')).toBe(wrapper.get('.field-label .v-text-overflow').attributes('id'));
	});

	it('shows a note when the field relates to an inactive collection', async () => {
		collectionInactive.value = true;

		const wrapper = mount(FormField, {
			props: { field: baseField },
			global,
		});

		expect(wrapper.text()).toContain('This collection is inactive');

		collectionInactive.value = false;
	});

	it('should show FormFieldLabel in batch mode if field.meta.special does not include "no-data"', () => {
		const wrapper = mount(FormField, {
			props: {
				field: { ...baseField, hideLabel: true, meta: { ...baseField.meta, special: [] } },
				batchMode: true,
				batchActive: true,
			},
			global,
		});

		// Label should be visible
		expect(wrapper.findComponent({ name: 'FormFieldLabel' }).exists()).toBe(true);
	});

	it('should hide FormFieldLabel in batch mode if field.meta.special includes "no-data"', () => {
		const wrapper = mount(FormField, {
			props: {
				field: { ...baseField, hideLabel: true, meta: { ...baseField.meta, special: ['no-data'] } },
				batchMode: true,
				batchActive: true,
			},
			global,
		});

		// Label should be hidden
		expect(wrapper.findComponent({ name: 'FormFieldLabel' }).exists()).toBe(false);
	});

	it('should hide FormFieldLabel if field.hideLabel is true and not in batch mode', () => {
		const wrapper = mount(FormField, {
			props: {
				field: { ...baseField, hideLabel: true },
				batchMode: false,
			},
			global,
		});

		expect(wrapper.findComponent({ name: 'FormFieldLabel' }).exists()).toBe(false);
	});

	describe('interfaceLocked', () => {
		// force the VMenu content (FormFieldMenu) to render without opening the menu
		const globalWithOpenMenu = {
			...global,
			stubs: {
				VMenu: { template: '<div><slot name="activator" :toggle="() => {}" :active="false" /><slot /></div>' },
				// VListItem (inside FormFieldMenu) pulls in vue-router's useLink
				VListItem: { template: '<li><slot /></li>' },
			},
		};

		it('passes interfaceLocked=false to the menu by default', () => {
			const wrapper = mount(FormField, { props: { field: baseField }, global: globalWithOpenMenu });

			expect(wrapper.findComponent({ name: 'FormFieldMenu' }).props('interfaceLocked')).toBe(false);
		});

		it('relays the interface readonly signal to the menu', async () => {
			const wrapper = mount(FormField, { props: { field: baseField }, global: globalWithOpenMenu });

			wrapper.findComponent({ name: 'FormFieldInterface' }).vm.$emit('readonly', true);
			await wrapper.vm.$nextTick();

			expect(wrapper.findComponent({ name: 'FormFieldMenu' }).props('interfaceLocked')).toBe(true);
		});

		it('disables the raw editor drawer once the interface locks so viewing raw stays read-only', async () => {
			const wrapper = mount(FormField, { props: { field: baseField }, global: globalWithOpenMenu });

			expect(wrapper.findComponent({ name: 'FormFieldRawEditor' }).props('disabled')).toBe(false);

			wrapper.findComponent({ name: 'FormFieldInterface' }).vm.$emit('readonly', true);
			await wrapper.vm.$nextTick();

			expect(wrapper.findComponent({ name: 'FormFieldRawEditor' }).props('disabled')).toBe(true);
		});
	});

	describe('isNonEditable', () => {
		it('should pass non-editable=false when neither prop nor meta is set', () => {
			const wrapper = mount(FormField, {
				props: {
					field: baseField,
				},
				global,
			});

			const fieldInterface = wrapper.findComponent({ name: 'FormFieldInterface' });
			expect(fieldInterface.props('nonEditable')).toBe(false);
		});

		it('should pass non-editable=true when nonEditable prop is true', () => {
			const wrapper = mount(FormField, {
				props: {
					field: baseField,
					nonEditable: true,
				},
				global,
			});

			const fieldInterface = wrapper.findComponent({ name: 'FormFieldInterface' });
			expect(fieldInterface.props('nonEditable')).toBe(true);
		});

		it('should pass non-editable=true when field.meta.non_editable is true', () => {
			const wrapper = mount(FormField, {
				props: {
					field: { ...baseField, meta: { ...baseField.meta, non_editable: true } },
				},
				global,
			});

			const fieldInterface = wrapper.findComponent({ name: 'FormFieldInterface' });
			expect(fieldInterface.props('nonEditable')).toBe(true);
		});

		it('should pass non-editable=false when a non-relational field is readonly', () => {
			const wrapper = mount(FormField, {
				props: {
					field: { ...baseField, meta: { ...baseField.meta, readonly: true } },
				},
				global,
			});

			const fieldInterface = wrapper.findComponent({ name: 'FormFieldInterface' });
			expect(fieldInterface.props('nonEditable')).toBe(false);
		});

		describe('readonly relational fields', () => {
			const readonlyField = { ...baseField, meta: { ...baseField.meta, readonly: true } };

			beforeEach(() => {
				fieldInterface.value = { relational: true };
			});

			afterEach(() => {
				fieldInterface.value = {};
				collectionInactive.value = false;
			});

			function getInterfaceProps(props: InstanceType<typeof FormField>['$props']) {
				const { disabled, nonEditable } = mount(FormField, { props, global })
					.findComponent({ name: 'FormFieldInterface' })
					.props();

				return { disabled, nonEditable };
			}

			it('should stay browsable but not editable', () => {
				expect(getInterfaceProps({ field: readonlyField })).toEqual({ disabled: true, nonEditable: true });
			});

			it('should be frozen when only disabled', () => {
				expect(getInterfaceProps({ field: baseField, disabled: true })).toEqual({ disabled: true, nonEditable: false });
			});

			it('should be frozen in batch mode', () => {
				expect(getInterfaceProps({ field: readonlyField, batchMode: true, batchActive: false })).toEqual({
					disabled: true,
					nonEditable: false,
				});
			});

			it('should be frozen when a related collection is inactive', () => {
				collectionInactive.value = true;

				expect(getInterfaceProps({ field: readonlyField })).toEqual({ disabled: true, nonEditable: false });
			});
		});
	});
});
