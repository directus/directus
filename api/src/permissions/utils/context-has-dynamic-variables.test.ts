import { beforeEach, expect, test } from 'vitest';
import { contextHasDynamicVariables } from './context-has-dynamic-variables.js';
import type { DynamicVariableContext } from './extract-required-dynamic-variable-context.js';

const context: DynamicVariableContext = {
	$CURRENT_USER: new Set(),
	$CURRENT_ROLE: new Set(),
	$CURRENT_ROLES: new Set(),
	$CURRENT_POLICIES: new Set(),
};

beforeEach(() => {
	Object.values(context).forEach((v) => v.clear());
});

test('Returns false if context is empty', () => {
	expect(contextHasDynamicVariables(context)).toBe(false);
});

test('Returns true if context contains value', () => {
	context.$CURRENT_ROLE.add('id');
	expect(contextHasDynamicVariables(context)).toBe(true);
});
