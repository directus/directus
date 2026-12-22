import { createTestingPinia } from '@pinia/testing';
import { mount } from '@vue/test-utils';
import { describe, expect, test, vi } from 'vitest';
import AiInputSubmit from './ai-input-submit.vue';
import { generateRouter } from '@/__utils__/router';
import { i18n } from '@/lang';

type Props = InstanceType<typeof AiInputSubmit>['$props'];

function mountSubmit(props: Partial<Props>) {
	return mount(AiInputSubmit, {
		props: { status: 'ready', canSubmit: true, canStop: true, ...props },
		global: { plugins: [i18n, createTestingPinia({ createSpy: vi.fn }), generateRouter()] },
	});
}

describe('AiInputSubmit', () => {
	test.each([
		{ props: { status: 'ready' }, label: 'Send message', icon: 'arrow_upward', event: 'submit' },
		{ props: { status: 'streaming' }, label: 'Stop response', icon: 'stop_circle', event: 'stop' },
		{ props: { status: 'submitted' }, label: 'Stop response', icon: 'stop_circle', event: 'stop' },
		{ props: { status: 'ready', isProcessing: true }, label: 'Stop response', icon: 'stop_circle', event: 'stop' },
		{ props: { status: 'error' }, label: 'Retry', icon: 'replay', event: 'reload' },
	] as { props: Partial<Props>; label: string; icon: string; event: string }[])(
		'is named $label and emits $event for $props',
		async ({ props, label, icon, event }) => {
			const wrapper = mountSubmit(props);
			const button = wrapper.get('button');

			expect(button.attributes('aria-label')).toBe(label);
			expect(wrapper.get('[data-icon]').attributes('data-icon')).toBe(icon);

			await button.trigger('click');

			expect(Object.keys(wrapper.emitted()).filter((name) => name !== 'click')).toEqual([event]);
		},
	);

	test('keeps its name while disabled', () => {
		const button = mountSubmit({ canSubmit: false }).get('button');

		expect(button.attributes('disabled')).toBeDefined();
		expect(button.attributes('aria-label')).toBe('Send message');
	});
});
