import { describe, expect, test } from 'vitest';
import { flattenVersionSystemFields, isVersionSystemField } from './utils.js';

describe('isReservedVersionField', () => {
	test('reserves the version system fields and the version reference prefix', () => {
		expect(isVersionSystemField('version_type')).toBe(true);
		expect(isVersionSystemField('version_id')).toBe(true);
		expect(isVersionSystemField('version_ref_author')).toBe(true);
	});

	test('allows other field names', () => {
		expect(isVersionSystemField('version')).toBe(false);
		expect(isVersionSystemField('version_number')).toBe(false);
		expect(isVersionSystemField('title')).toBe(false);
	});
});

describe('flattenVersionSystemFields', () => {
	test('moves directus_version into system columns', () => {
		expect(flattenVersionSystemFields({ id: 1, directus_version: { id: 2, type: 'draft' } })).toEqual({
			id: 1,
			version_id: 2,
			version_type: 'draft',
		});
	});

	test('leaves nested values like JSON untouched', () => {
		const json = { directus_version: { foo: 1 } };

		expect(flattenVersionSystemFields({ data: json, directus_version: { id: 2 } })).toEqual({
			data: json,
			version_id: 2,
		});
	});

	test('rejects unknown keys', () => {
		expect(() => flattenVersionSystemFields({ directus_version: { foo: 1 } })).toThrow();
	});
});
