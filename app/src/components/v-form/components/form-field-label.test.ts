import { mount } from '@vue/test-utils';
import { describe, expect, test } from 'vitest';
import type { ComparisonContext, FormField } from '../types';
import FormFieldLabel from './form-field-label.vue';
import type { GlobalMountOptions } from '@/__utils__/types';
import { i18n } from '@/lang';

const field = { field: 'title', name: 'Title', meta: {} } as FormField;

const global: GlobalMountOptions = {
	stubs: ['v-icon', 'v-checkbox', 'v-chip', 'v-text-overflow', 'collab-indicator-field'],
	directives: { tooltip: () => undefined },
	plugins: [i18n],
};

describe('FormFieldLabel', () => {
	test('names the batch checkbox after the field', () => {
		const wrapper = mount(FormFieldLabel, {
			props: { field, toggle: () => undefined, batchMode: true },
			global,
		});

		expect(wrapper.get('v-checkbox-stub').attributes('aria-label')).toBe('Select Title');
	});

	test('names the comparison checkbox after the field', () => {
		const comparison = {
			fields: new Set(['title']),
			onToggleField: () => undefined,
		} as unknown as ComparisonContext;

		const wrapper = mount(FormFieldLabel, {
			props: { field, toggle: () => undefined, comparison },
			global,
		});

		expect(wrapper.get('v-checkbox-stub.comparison-checkbox').attributes('aria-label')).toBe('Select Title');
	});
});
