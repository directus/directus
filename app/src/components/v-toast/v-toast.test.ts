import { mount } from '@vue/test-utils';
import { ToastProvider, ToastViewport } from 'reka-ui';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { defineComponent, h, nextTick } from 'vue';
import { createI18n } from 'vue-i18n';
import VToast from './v-toast.vue';

const i18n = createI18n({
	legacy: false,
	locale: 'en-US',
	messages: { 'en-US': { dismiss: 'Dismiss' } },
});

type ToastProps = InstanceType<typeof VToast>['$props'];

async function mountToast(props: ToastProps) {
	const Host = defineComponent({
		render: () => h(ToastProvider, () => [h(VToast, props), h(ToastViewport)]),
	});

	const wrapper = mount(Host, {
		attachTo: document.body,
		global: { plugins: [i18n], stubs: ['v-icon', 'v-progress-circular'] },
	});

	// The toast teleports into the viewport, and the viewport exists only after the first render.
	await nextTick();

	return wrapper.findComponent(VToast);
}

const toast = () => document.querySelector<HTMLElement>('.v-toast');
const viewport = () => document.querySelector<HTMLElement>('ol')!;

// Reka waits one more tick after `open` changes to look for a leave animation, so one `nextTick` is too few.
const leave = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
	document.body.innerHTML = '';
});

describe('variants', () => {
	test('renders the title only', async () => {
		await mountToast({ title: 'Item saved' });

		expect(toast()!.querySelector('.title')!.textContent).toBe('Item saved');
		expect(toast()!.querySelector('.description')).toBeNull();
		expect(toast()!.querySelector('.actions')).toBeNull();
	});

	test('renders the description', async () => {
		await mountToast({ title: 'Item saved', description: 'The main version has your changes.' });

		expect(toast()!.querySelector('.description')!.textContent).toBe('The main version has your changes.');
	});

	test('renders one button for each action', async () => {
		const actions = [
			{ label: 'Undo', handler: vi.fn() },
			{ label: 'Open the archive', handler: vi.fn() },
		];

		await mountToast({ title: 'Item deleted', actions });

		const labels = [...toast()!.querySelectorAll('.action')].map((button) => button.textContent!.trim());
		expect(labels).toEqual(['Undo', 'Open the archive']);
	});

	test('sets the accent class and the default icon from the type', async () => {
		await mountToast({ title: 'Import failed', type: 'error' });

		expect(toast()!.classList).toContain('error');
		expect(toast()!.querySelector('.icon v-icon-stub')!.getAttribute('name')).toBe('error');
	});
});

describe('states of a task', () => {
	test('shows a spinner in place of the icon while it loads', async () => {
		await mountToast({ title: 'Uploading 3 files', loading: true });

		expect(toast()!.querySelector('.icon v-progress-circular-stub')).not.toBeNull();
		expect(toast()!.querySelector('.icon v-icon-stub')).toBeNull();
	});

	test('shows the progress on the bar when the toast has no timer', async () => {
		await mountToast({ title: 'Uploading 3 files', duration: Infinity, progress: 40 });

		expect(toast()!.querySelector<HTMLElement>('.accent')!.style.inlineSize).toBe('40%');
	});
});

describe('close behaviour', () => {
	test('the close button has an accessible name and closes the toast', async () => {
		const wrapper = await mountToast({ title: 'Item saved' });
		const close = toast()!.querySelector<HTMLButtonElement>('.close')!;

		expect(close.getAttribute('aria-label')).toBe('Dismiss');

		close.click();
		await leave();

		expect(toast()).toBeNull();
		expect(wrapper.emitted('closed')).toHaveLength(1);
	});

	test('has no close button and ignores Esc when it is not closeable', async () => {
		await mountToast({ title: 'Drop to upload', closeable: false });

		expect(toast()!.querySelector('.close')).toBeNull();

		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		await leave();

		expect(toast()).not.toBeNull();
	});

	test('stays open after its duration when it is not closeable', async () => {
		await mountToast({ title: 'Drop to upload', closeable: false, duration: 1000 });

		await vi.advanceTimersByTimeAsync(5000);

		expect(toast()).not.toBeNull();
	});

	test('closes on Esc', async () => {
		await mountToast({ title: 'Item saved' });

		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		await leave();

		expect(toast()).toBeNull();
	});

	test('closes when the duration ends', async () => {
		const wrapper = await mountToast({ title: 'Item saved', duration: 1000 });

		await vi.advanceTimersByTimeAsync(999);
		expect(toast()).not.toBeNull();

		await vi.advanceTimersByTimeAsync(1);
		expect(toast()).toBeNull();
		expect(wrapper.emitted('closed')).toHaveLength(1);
	});

	test('stops the timer while the pointer is on the viewport', async () => {
		await mountToast({ title: 'Item saved', duration: 1000 });

		await vi.advanceTimersByTimeAsync(600);
		viewport().dispatchEvent(new Event('pointermove'));
		await vi.advanceTimersByTimeAsync(5000);
		expect(toast()).not.toBeNull();

		viewport().dispatchEvent(new Event('pointerleave'));
		await vi.advanceTimersByTimeAsync(399);
		expect(toast()).not.toBeNull();

		await vi.advanceTimersByTimeAsync(1);
		expect(toast()).toBeNull();
	});

	test('stops the timer while focus is in the viewport', async () => {
		await mountToast({ title: 'Item saved', duration: 1000 });

		toast()!.focus();
		await vi.advanceTimersByTimeAsync(5000);
		expect(toast()).not.toBeNull();

		toast()!.blur();
		await vi.advanceTimersByTimeAsync(1000);
		expect(toast()).toBeNull();
	});

	test('stays open and shows no countdown when the duration is Infinity', async () => {
		await mountToast({ title: 'Import failed', duration: Infinity });

		await vi.advanceTimersByTimeAsync(60_000);

		expect(toast()).not.toBeNull();
		expect(toast()!.querySelector('.track')).toBeNull();
	});
});

describe('actions', () => {
	test('runs the handler and closes the toast', async () => {
		const handler = vi.fn();
		const wrapper = await mountToast({ title: 'Item deleted', actions: [{ label: 'Undo', handler }] });

		toast()!.querySelector<HTMLButtonElement>('.action')!.click();
		await leave();

		expect(handler).toHaveBeenCalledOnce();
		expect(toast()).toBeNull();
		expect(wrapper.emitted('closed')).toHaveLength(1);
	});

	test('uses the label as the alternative text when the action has none', async () => {
		await mountToast({
			title: 'Item deleted',
			actions: [
				{ label: 'Undo', handler: vi.fn() },
				{ label: 'Open', altText: 'Go to the archive to restore the item', handler: vi.fn() },
			],
		});

		const altTexts = [...toast()!.querySelectorAll<HTMLElement>('.action')].map(
			(button) => button.dataset.rekaToastAnnounceAlt,
		);

		expect(altTexts).toEqual(['Undo', 'Go to the archive to restore the item']);
	});
});
