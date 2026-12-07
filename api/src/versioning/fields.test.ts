import { describe, expect, test } from 'vitest';
import { assertSystemColumn, isSystemField, mapAggregate, rewriteSort, toSystemColumn } from './fields.js';

describe('isSystemField', () => {
	test.each([
		['directus_version', true],
		['directus_version.type', true],
		['directus_versions', false],
		['title', false],
		['author.directus_version.type', false],
	])('%s → %s', (field, expected) => {
		expect(isSystemField(field)).toBe(expected);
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
		expect(toSystemColumn('directus_version.user_created')).toBe('version_user_created');
	});

	test('keeps other fields', () => {
		expect(toSystemColumn('title')).toBe('title');
	});
});

describe('rewriteSort', () => {
	test.each([
		['directus_version.type', 'version_type'],
		['-directus_version.type', '-version_type'],
		['title', 'title'],
		['-title', '-title'],
	])('%s → %s', (sort, expected) => {
		expect(rewriteSort(sort)).toBe(expected);
	});
});

describe('mapAggregate', () => {
	test('maps the fields of every aggregate function', () => {
		expect(
			mapAggregate({ count: ['*'], sum: ['a', 'b'] }, (fields) => fields.map((field) => field.toUpperCase())),
		).toEqual({ count: ['*'], sum: ['A', 'B'] });
	});
});
