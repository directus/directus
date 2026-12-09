import { describe, expect, test } from 'vitest';
import { assertSystemColumn, isVersionSystemField, toVersionSystemColumn } from './fields.js';

describe('isSystemField', () => {
	test.each([
		['directus_version', false],
		['directus_version.type', true],
		['directus_version.unknown', false],
		['directus_versions', false],
		['title', false],
		['author.directus_version.type', false],
	])('%s → %s', (field, expected) => {
		expect(isVersionSystemField(field)).toBe(expected);
	});
});

describe('assertSystemColumn', () => {
	test('passes for keys that exist', () => {
		expect(() => assertSystemColumn('type')).not.toThrow();
		expect(() => assertSystemColumn('date_created')).not.toThrow();
	});

	test('throws on unknown keys', () => {
		expect(() => assertSystemColumn('unknown')).toThrow('"directus_version.unknown" doesn\'t exist');
	});
});

describe('toSystemColumn', () => {
	test('maps version system fields to their column', () => {
		expect(toVersionSystemColumn('directus_version.user_created')).toBe('version_user_created');
	});

	test('keeps other fields', () => {
		expect(toVersionSystemColumn('title')).toBe('title');
	});
});
