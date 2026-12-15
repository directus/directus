import { expect, test } from 'vitest';
import { toRule } from '../../__utils__/access.js';
import { dedupeAccess } from './dedupe-access.js';

test('Merges field sets where filters are identical', () => {
	const output = dedupeAccess([
		toRule({ permissions: {}, fields: ['test-field-a', 'test-field-b'] }),
		toRule({ permissions: {}, fields: ['test-field-b', 'test-field-c'] }),
		toRule({ permissions: { status: { _eq: 'published' } }, fields: ['test-field-excluded'] }),
	]);

	expect(output).toEqual([
		{
			permissions: {},
			fields: new Set(['test-field-a', 'test-field-b', 'test-field-c']),
		},
		{
			permissions: { status: { _eq: 'published' } },
			fields: new Set(['test-field-excluded']),
		},
	]);
});

test('Merges rules where filter is identical but ordered differently', () => {
	const output = dedupeAccess([
		toRule({ permissions: { _and: [{ a: { _eq: 1 } }, { b: { _eq: 2 } }] }, fields: ['test-field-a', 'test-field-b'] }),
		toRule({ permissions: { _and: [{ b: { _eq: 2 } }, { a: { _eq: 1 } }] }, fields: ['test-field-b', 'test-field-c'] }),
	]);

	expect(output).toEqual([
		{
			permissions: { _and: [{ a: { _eq: 1 } }, { b: { _eq: 2 } }] },
			fields: new Set(['test-field-a', 'test-field-b', 'test-field-c']),
		},
	]);
});

test('Merges rules without a filter with rules with an empty filter', () => {
	const output = dedupeAccess([
		toRule({ permissions: null, fields: ['test-field-a'] }),
		toRule({ permissions: {}, fields: ['test-field-b'] }),
	]);

	expect(output).toEqual([{ permissions: null, fields: new Set(['test-field-a', 'test-field-b']) }]);
});
