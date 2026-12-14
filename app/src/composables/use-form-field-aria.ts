import { computed, type ComputedRef, inject, type InjectionKey, provide } from 'vue';

export type FormFieldAria = {
	label?: string;
	labelledby?: string;
	describedby?: string;
	required?: boolean;
};

type AriaAttributes = {
	'aria-label'?: string;
	'aria-labelledby'?: string;
	'aria-describedby'?: string;
	'aria-required'?: 'true';
};

const formFieldAriaKey: InjectionKey<ComputedRef<FormFieldAria> | null> = Symbol('form-field-aria');

export function provideFormFieldAria(aria: ComputedRef<FormFieldAria>) {
	provide(formFieldAriaKey, aria);
}

/** Stops the field label from naming inputs in an overlay that the field opens */
export function clearFormFieldAria() {
	provide(formFieldAriaKey, null);
}

/** ARIA attributes of the enclosing form field, for the native control that holds the field value */
export function useFormFieldAria(attrs: Record<string, unknown> = {}): ComputedRef<AriaAttributes> {
	const context = inject(formFieldAriaKey, null);

	return computed(() => {
		const aria = context?.value;
		if (!aria) return {};

		const result: AriaAttributes = {};
		const hasOwnName = Boolean(attrs['aria-label'] || attrs['aria-labelledby']);

		if (!hasOwnName) {
			if (aria.labelledby) result['aria-labelledby'] = aria.labelledby;
			else if (aria.label) result['aria-label'] = aria.label;
		}

		if (aria.describedby) result['aria-describedby'] = aria.describedby;
		if (aria.required) result['aria-required'] = 'true';

		return result;
	});
}
