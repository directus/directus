import { ForbiddenError } from '@directus/errors';
import { expect, test } from 'vitest';
import { toRule } from '../../../../../__utils__/access.js';
import { validatePathPermissions } from './validate-path-permissions.js';

const rule = (fields: string[]) => toRule({ fields });

test('Throws without rules', () => {
	expect(() => validatePathPermissions('test.path', 'test-collection', new Set(), [])).toThrowError(ForbiddenError);
});

test('Returns without throwing if a rule grants *', () => {
	expect(() =>
		validatePathPermissions('test.path', 'test-collection', new Set(['test-field-b']), [rule(['*'])]),
	).not.toThrow();
});

test('Throws if field is requested but not granted', () => {
	expect(() =>
		validatePathPermissions('test.path', 'test-collection', new Set(['test-field-b']), [rule(['test-field-a'])]),
	).toThrowError(ForbiddenError);
});

test('Throws if fields are requested but not granted', () => {
	expect(() =>
		validatePathPermissions('test.path', 'test-collection', new Set(['test-field-b', 'test-field-c']), [
			rule(['test-field-a']),
		]),
	).toThrowError(ForbiddenError);
});

test('Combines the fields of all rules', () => {
	expect(() =>
		validatePathPermissions('test.path', 'test-collection', new Set(['test-field-a', 'test-field-b']), [
			rule(['test-field-a']),
			rule(['test-field-b']),
		]),
	).not.toThrow();
});

test('Returns without throwing for version system fields that are not granted', () => {
	expect(() =>
		validatePathPermissions('test.path', 'test-collection', new Set(['test-field-a', 'directus_version.name']), [
			rule(['test-field-a']),
		]),
	).not.toThrow();
});

test('Throws for version system fields without rules', () => {
	expect(() =>
		validatePathPermissions('test.path', 'test-collection', new Set(['directus_version.name']), []),
	).toThrowError(ForbiddenError);
});
