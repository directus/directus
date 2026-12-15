import { omitBy, pickBy } from 'lodash-es';
import { computed, useAttrs } from 'vue';

const isAria = (_value: unknown, key: string) => key.startsWith('aria-');

/** Splits the fallthrough attributes, so a component can put `aria-*` on its focusable element and not on its root */
export function useAriaAttrs() {
	const attrs = useAttrs();

	const ariaAttrs = computed(() => pickBy(attrs, isAria));
	const rootAttrs = computed(() => omitBy(attrs, isAria));

	return { ariaAttrs, rootAttrs };
}
