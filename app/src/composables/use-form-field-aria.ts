import {
	computed,
	type ComputedRef,
	inject,
	type InjectionKey,
	type MaybeRefOrGetter,
	onUnmounted,
	provide,
	type Ref,
	ref,
	toValue,
	watch,
} from 'vue';

export type FormFieldAria = {
	label?: string;
	labelledby?: string;
	describedby?: string;
	required?: boolean;
};

type ControlAria = {
	'aria-label'?: string;
	'aria-labelledby'?: string;
	'aria-describedby'?: string;
	'aria-required'?: 'true';
};

type GroupAria = {
	role?: 'group';
	'aria-labelledby'?: string;
	'aria-describedby'?: string;
};

type FormFieldAriaContext = {
	aria: ComputedRef<FormFieldAria>;
	controlCount: Ref<number>;
};

const formFieldAriaSymbol: InjectionKey<FormFieldAriaContext | null> = Symbol('form-field-aria');

export function provideFormFieldAria(aria: ComputedRef<FormFieldAria>) {
	provide(formFieldAriaSymbol, { aria, controlCount: ref(0) });
}

/** Stops interfaces that this interface embeds as sub-controls from taking the field label */
export function isolateFormFieldAria() {
	provide(formFieldAriaSymbol, null);
}

type FormFieldAriaOptions = {
	required?: boolean;
	rendered?: MaybeRefOrGetter<boolean>;
};

/**
 * ARIA attributes for the one control that holds the field value; `required: false` for roles without `aria-required`,
 * `rendered` for a control behind a condition, so the wrapper keeps the field label while the control is absent
 */
export function useFormFieldAria({
	required = true,
	rendered = true,
}: FormFieldAriaOptions = {}): ComputedRef<ControlAria> {
	const context = inject(formFieldAriaSymbol, null);

	if (context) {
		let counted = false;

		const setCounted = (value: boolean) => {
			if (value === counted) return;
			counted = value;
			context.controlCount.value += value ? 1 : -1;
		};

		watch(() => toValue(rendered), setCounted, { immediate: true });
		onUnmounted(() => setCounted(false));
	}

	return computed(() => {
		const aria = context?.aria.value;
		if (!aria) return {};

		const result: ControlAria = {};

		if (aria.labelledby) result['aria-labelledby'] = aria.labelledby;
		else if (aria.label) result['aria-label'] = aria.label;

		if (aria.describedby) result['aria-describedby'] = aria.describedby;
		if (required && aria.required) result['aria-required'] = 'true';

		return result;
	});
}

/** Group attributes for the interface wrapper, used while no control in the interface takes the field label */
export function useFormFieldGroupAria(): ComputedRef<GroupAria> {
	const context = inject(formFieldAriaSymbol, null);

	return computed(() => {
		const aria = context?.aria.value;
		if (!context || !aria?.labelledby || context.controlCount.value > 0) return {};

		const result: GroupAria = { role: 'group', 'aria-labelledby': aria.labelledby };

		if (aria.describedby) result['aria-describedby'] = aria.describedby;

		return result;
	});
}
