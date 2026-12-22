import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { VersionChipVariant } from './types';
import VersionChip from './version-chip.vue';
import { i18n } from '@/lang';

const global = {
	plugins: [i18n],
	stubs: {
		VChip: {
			props: ['kind', 'outlined', 'clickable'],
			template: '<button :class="[`kind-${kind}`, { outlined, clickable }]"><slot /></button>',
		},
		VIcon: { props: ['name'], template: '<i :data-name="name" />' },
		VTextOverflow: { props: ['text'], template: '<span>{{ text }}</span>' },
	},
};

const ARROW = '[data-name="arrow_drop_down"]';

describe('VersionChip', () => {
	it.each<{ variant: VersionChipVariant; kind: string; leading: string | null; text: string; outlined?: boolean }>([
		{ variant: 'published', kind: 'success', leading: 'dot', text: 'Published' },
		{ variant: 'unpublished', kind: 'neutral', leading: 'dot', text: 'Unpublished' },
		{ variant: 'archived', kind: 'warning', leading: 'dot', text: 'Archived' },
		{ variant: 'draft', kind: 'secondary', leading: 'draft', text: 'Draft' },
		{ variant: 'version', kind: 'neutral', leading: null, text: 'Version' },
		{ variant: 'live', kind: 'success', leading: 'sensors', text: 'Live' },
		{ variant: 'versioned', kind: 'primary', leading: 'public', text: 'Versioned' },
		{ variant: 'editing', kind: 'neutral', leading: 'edit', text: 'Editing' },
		{ variant: 'new-draft', kind: 'neutral', leading: 'add', text: 'New Draft', outlined: true },
		{ variant: 'pinned', kind: 'neutral', leading: 'keep', text: 'Version' },
		{ variant: 'any-version', kind: 'neutral', leading: 'content_copy', text: 'All Versions', outlined: true },
	])('renders the $variant variant', ({ variant, kind, leading, text, outlined = false }) => {
		const wrapper = mount(VersionChip, { global, props: { variant } });
		const leadingIcon = wrapper.find('.leading-icon');

		expect(wrapper.classes()).toContain(`kind-${kind}`);
		expect(wrapper.classes('outlined')).toBe(outlined);
		expect(wrapper.text()).toBe(text);
		expect(wrapper.find('.dot').exists()).toBe(leading === 'dot');
		expect(leadingIcon.exists() ? leadingIcon.attributes('data-name') : null).toBe(leading === 'dot' ? null : leading);
	});

	it('shows the label instead of the default text', () => {
		const wrapper = mount(VersionChip, { global, props: { variant: 'version', label: 'Spring Sale' } });
		expect(wrapper.text()).toBe('Spring Sale');
	});

	it('shows the arrow and passes clicks through when clickable', async () => {
		const onClick = vi.fn();

		const wrapper = mount(VersionChip, {
			global,
			props: { variant: 'published', clickable: true },
			attrs: { onClick },
		});

		await wrapper.trigger('click');

		expect(wrapper.classes()).toContain('clickable');
		expect(wrapper.find(ARROW).exists()).toBe(true);
		expect(onClick).toHaveBeenCalledOnce();
	});

	it.each<VersionChipVariant>(['pinned', 'any-version'])('always shows the arrow for %s', (variant) => {
		const wrapper = mount(VersionChip, { global, props: { variant } });
		expect(wrapper.find(ARROW).exists()).toBe(true);
	});

	it('has no arrow when not clickable', () => {
		const wrapper = mount(VersionChip, { global, props: { variant: 'published' } });

		expect(wrapper.classes()).not.toContain('clickable');
		expect(wrapper.find(ARROW).exists()).toBe(false);
	});
});
