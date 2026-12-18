import { library } from '@fortawesome/fontawesome-svg-core';
import { createTestingPinia } from '@pinia/testing';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, test, vi } from 'vitest';
import type { DirectiveBinding, ObjectDirective } from 'vue';
import VIcon from './v-icon.vue';
import Tooltip, { FALLBACK_LABEL_ATTRIBUTE } from '@/directives/tooltip';

test('Mount component', () => {
	expect(VIcon).toBeTruthy();

	const wrapper = mount(VIcon, {
		props: {
			name: 'close',
		},
		global: {
			plugins: [
				createTestingPinia({
					createSpy: vi.fn,
				}),
			],
		},
	});

	expect(wrapper.html()).toMatchSnapshot();
});

test('style props', () => {
	const props = ['x-small', 'small', 'large', 'x-large', 'left', 'right'];

	for (const prop of props) {
		const wrapper = mount(VIcon, {
			props: {
				name: 'close',
				[prop]: true,
			},
			global: {
				plugins: [
					createTestingPinia({
						createSpy: vi.fn,
					}),
				],
			},
		});

		expect(wrapper.classes()).toContain(prop);
	}
});

test('custom icon', () => {
	const wrapper = mount(VIcon, {
		props: {
			name: 'signal_wifi_3_bar',
		},
		global: {
			plugins: [
				createTestingPinia({
					createSpy: vi.fn,
				}),
			],
		},
	});

	expect(wrapper.find('svg').exists()).toBeTruthy();
});

test('social icon', async () => {
	const wrapper = mount(VIcon, {
		props: {
			name: 'docker',
		},
		global: {
			plugins: [
				createTestingPinia({
					createSpy: vi.fn,
				}),
			],
		},
	});

	// SocialIcon is loaded asynchronously via defineAsyncComponent
	await vi.dynamicImportSettled();
	await flushPromises();

	expect(wrapper.find('svg').exists()).toBeTruthy();
});

test('should only load fontawesome brand icons when using social icon', async () => {
	const libraryAddSpy = vi.spyOn(library, 'add');

	mount(VIcon, {
		props: {
			name: 'close', // non-social icon
		},
		global: {
			plugins: [
				createTestingPinia({
					createSpy: vi.fn,
				}),
			],
		},
	});

	await vi.dynamicImportSettled();
	await flushPromises();

	expect(libraryAddSpy).not.toHaveBeenCalled();

	mount(VIcon, {
		props: {
			name: 'vuejs', // social icon
		},
		global: {
			plugins: [
				createTestingPinia({
					createSpy: vi.fn,
				}),
			],
		},
	});

	// SocialIcon is loaded asynchronously via defineAsyncComponent
	await vi.dynamicImportSettled();
	await flushPromises();

	expect(libraryAddSpy).toHaveBeenCalledOnce();
});

test('RTL icon mirroring', () => {
	// Test with LTR direction - should not be mirrored
	const wrapperLtr = mount(VIcon, {
		props: {
			name: 'arrow_forward', // This is in RTL_REVERSE_ICONS
		},
		global: {
			plugins: [
				createTestingPinia({
					createSpy: vi.fn,
					stubActions: false,
					initialState: {
						userStore: {
							currentUser: { text_direction: 'ltr' },
						},
					},
				}),
			],
		},
	});

	expect(wrapperLtr.classes()).not.toContain('mirrored');

	// Test with RTL direction - should be mirrored
	const wrapperRtl = mount(VIcon, {
		props: {
			name: 'arrow_forward', // This is in RTL_REVERSE_ICONS
		},
		global: {
			plugins: [
				createTestingPinia({
					createSpy: vi.fn,
					stubActions: false,
					initialState: {
						userStore: {
							currentUser: { text_direction: 'rtl' },
						},
					},
				}),
			],
		},
	});

	expect(wrapperRtl.classes()).toContain('mirrored');

	// Test with RTL direction but non-RTL icon - should not be mirrored
	const wrapperRtlNonRtlIcon = mount(VIcon, {
		props: {
			name: 'close', // This is NOT in RTL_REVERSE_ICONS
		},
		global: {
			plugins: [
				createTestingPinia({
					createSpy: vi.fn,
					stubActions: false,
					initialState: {
						userStore: {
							currentUser: { text_direction: 'rtl' },
						},
					},
				}),
			],
		},
	});

	expect(wrapperRtlNonRtlIcon.classes()).not.toContain('mirrored');
});

test('RTL icon mirroring with different RTL icons', () => {
	const rtlIcons = ['arrow_back', 'chevron_left', 'chevron_right', 'navigate_before', 'navigate_next'];
	const nonRtlIcons = ['close', 'add', 'delete', 'edit', 'home'];

	// Test RTL icons in RTL mode - should be mirrored
	for (const iconName of rtlIcons) {
		const wrapper = mount(VIcon, {
			props: {
				name: iconName,
			},
			global: {
				plugins: [
					createTestingPinia({
						createSpy: vi.fn,
						stubActions: false,
						initialState: {
							userStore: {
								currentUser: { text_direction: 'rtl' },
							},
						},
					}),
				],
			},
		});

		expect(wrapper.classes()).toContain('mirrored');
	}

	// Test non-RTL icons in RTL mode - should not be mirrored
	for (const iconName of nonRtlIcons) {
		const wrapper = mount(VIcon, {
			props: {
				name: iconName,
			},
			global: {
				plugins: [
					createTestingPinia({
						createSpy: vi.fn,
						stubActions: false,
						initialState: {
							userStore: {
								currentUser: { text_direction: 'rtl' },
							},
						},
					}),
				],
			},
		});

		expect(wrapper.classes()).not.toContain('mirrored');
	}
});

test.each(['lorem ipsum', '<details open ontoggle=alert(1)>', 'not_an_icon'])(
	'renders nothing for the unknown icon name "%s"',
	(name) => {
		const wrapper = mount(VIcon, {
			props: { name },
			global: {
				plugins: [
					createTestingPinia({
						createSpy: vi.fn,
					}),
				],
			},
		});

		expect(wrapper.find('i').exists()).toBe(false);
		expect(wrapper.text()).toBe('');
	},
);

describe('accessible name', () => {
	const global = { plugins: [createTestingPinia({ createSpy: vi.fn })] };

	test('hides the glyph from the accessibility tree', () => {
		const wrapper = mount(VIcon, { props: { name: 'close' }, global });

		expect(wrapper.find('i').attributes('aria-hidden')).toBe('true');
	});

	test('does not name an icon that is not clickable', () => {
		const wrapper = mount(VIcon, { props: { name: 'more_vert' }, global });

		expect(wrapper.attributes('aria-label')).toBeUndefined();
		expect(wrapper.attributes(FALLBACK_LABEL_ATTRIBUTE)).toBeUndefined();
	});

	test('falls back to the icon name for a clickable icon', () => {
		const wrapper = mount(VIcon, { props: { name: 'more_vert', clickable: true }, global });

		expect(wrapper.attributes('aria-label')).toBe('more vert');
		expect(wrapper.attributes(FALLBACK_LABEL_ATTRIBUTE)).toBe('');
	});

	test('keeps the aria-label it is given', () => {
		const wrapper = mount(VIcon, {
			props: { name: 'more_vert', clickable: true },
			attrs: { 'aria-label': 'Field options' },
			global,
		});

		expect(wrapper.attributes('aria-label')).toBe('Field options');
		expect(wrapper.attributes(FALLBACK_LABEL_ATTRIBUTE)).toBeUndefined();
	});

	test('takes its name from a tooltip', () => {
		const wrapper = mount(VIcon, {
			props: { name: 'more_vert', clickable: true },
			global,
		});

		const element = wrapper.element as HTMLElement;
		const directive = Tooltip as ObjectDirective<HTMLElement>;
		directive.beforeMount!(element, { value: 'Field options', modifiers: {} } as DirectiveBinding, null!, null);

		expect(element.getAttribute('aria-label')).toBe('Field options');
		expect(element.hasAttribute(FALLBACK_LABEL_ATTRIBUTE)).toBe(false);

		directive.unmounted!(element, { modifiers: {} } as DirectiveBinding, null!, null);

		expect(element.getAttribute('aria-label')).toBe('more vert');
		expect(element.hasAttribute(FALLBACK_LABEL_ATTRIBUTE)).toBe(true);
	});
});
