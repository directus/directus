import { createTestingPinia } from '@pinia/testing';
import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import VEmojiPicker from './v-emoji-picker.vue';
import { generateRouter } from '@/__utils__/router';
import { i18n } from '@/lang';

const { togglePicker } = vi.hoisted(() => ({ togglePicker: vi.fn() }));

vi.mock('@joeattardi/emoji-button', () => ({
	EmojiButton: class {
		on = vi.fn();
		destroyPicker = vi.fn();
		togglePicker = togglePicker;
	},
}));

test('names the button and toggles the picker from it', async () => {
	const wrapper = mount(VEmojiPicker, {
		global: { plugins: [i18n, createTestingPinia({ createSpy: vi.fn }), generateRouter()] },
	});

	const button = wrapper.get('button');

	expect(button.attributes('aria-label')).toBe('Add emoji');

	await button.trigger('click');

	expect(togglePicker).toHaveBeenCalledExactlyOnceWith(button.element);
});
