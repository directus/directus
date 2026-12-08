import { describe, expect, test, vi } from 'vitest';
import { flowStatusItems, flowStatusLabel } from './flow-status';

vi.mock('@/lang', () => ({ i18n: { global: { t: (key: string) => key } } }));

describe('flowStatusLabel', () => {
	test.each([
		['active', 'active'],
		['inactive', 'inactive'],
		['inactive-license', 'inactive_license'],
		['', 'inactive'],
	])('labels %s as %s', (status, label) => {
		expect(flowStatusLabel(status)).toBe(label);
	});
});

describe('flowStatusItems', () => {
	test('offers only active and inactive for a flow without the license status', () => {
		expect(flowStatusItems('inactive').map((item) => item.value)).toEqual(['active', 'inactive']);
	});

	test('keeps the license status for a flow that already has it', () => {
		expect(flowStatusItems('inactive-license')).toEqual([
			{ text: 'active', value: 'active' },
			{ text: 'inactive', value: 'inactive' },
			{ text: 'inactive_license', value: 'inactive-license' },
		]);
	});
});
