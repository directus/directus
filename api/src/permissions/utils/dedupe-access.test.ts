import { expect, test } from 'vitest';
import { dedupeAccess } from './dedupe-access.js';

test('Merges field sets where filters are identical', () => {
	const output = dedupeAccess([
		{ filter: {}, fields: new Set(['test-field-a', 'test-field-b']) },
		{ filter: {}, fields: new Set(['test-field-b', 'test-field-c']) },
		{ filter: { status: { _eq: 'published' } }, fields: new Set(['test-field-excluded']) },
	]);

	expect(output).toEqual([
		{
			filter: {},
			fields: new Set(['test-field-a', 'test-field-b', 'test-field-c']),
		},
		{
			filter: { status: { _eq: 'published' } },
			fields: new Set(['test-field-excluded']),
		},
	]);
});

test('Merges rules where filter is identical but ordered differently', () => {
	const output = dedupeAccess([
		{ filter: { _and: [{ a: { _eq: 1 } }, { b: { _eq: 2 } }] }, fields: new Set(['test-field-a', 'test-field-b']) },
		{ filter: { _and: [{ b: { _eq: 2 } }, { a: { _eq: 1 } }] }, fields: new Set(['test-field-b', 'test-field-c']) },
	]);

	expect(output).toEqual([
		{
			filter: { _and: [{ a: { _eq: 1 } }, { b: { _eq: 2 } }] },
			fields: new Set(['test-field-a', 'test-field-b', 'test-field-c']),
		},
	]);
});
