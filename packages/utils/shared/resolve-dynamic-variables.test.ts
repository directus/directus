import type { Filter } from '@directus/types';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { resolveDynamicVariables } from './resolve-dynamic-variables.js';

const accountability = { user: 'user-1', role: 'role-1', roles: ['role-1', 'role-2'] };

describe('resolveDynamicVariables', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(1632431505992));
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	test('should replace variables in operator values and plain values', () => {
		expect(
			resolveDynamicVariables({ owner: '$CURRENT_USER', date: { _lt: '$NOW' } } as Filter, accountability),
		).toEqual({ owner: 'user-1', date: { _lt: new Date(1632431505992) } });
	});

	test('should spread a list variable into a list', () => {
		expect(resolveDynamicVariables({ role: { _in: ['$CURRENT_ROLES', 'x'] } }, accountability)).toEqual({
			role: { _in: ['role-1', 'role-2', 'x'] },
		});
	});

	test('should read nested values from the context', () => {
		expect(
			resolveDynamicVariables({ name: { _eq: '$CURRENT_USER.first_name' } }, accountability, {
				$CURRENT_USER: { first_name: 'Tim' } as any,
			}),
		).toEqual({ name: { _eq: 'Tim' } });
	});

	test('should resolve variables inside _json', () => {
		expect(
			resolveDynamicVariables({ data: { _json: { a: { _eq: '$CURRENT_ROLE' } } } } as Filter, accountability),
		).toEqual({ data: { _json: { a: { _eq: 'role-1' } } } });
	});

	test('should not expand or coerce', () => {
		expect(resolveDynamicVariables({ a: 'true', b: 'c' } as Filter, accountability)).toEqual({ a: 'true', b: 'c' });
	});
});
