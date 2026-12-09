import { ForbiddenError } from '@directus/errors';
import { SchemaBuilder } from '@directus/schema-builder';
import { describe, expect, test } from 'vitest';
import { validatePathExistence } from './validate-path-existence.js';

test('Throws if collection does not exist in the schema', () => {
	const schema = new SchemaBuilder().build();

	expect(() => validatePathExistence('test.path', 'test-collection', new Set(), schema)).toThrowError(ForbiddenError);
});

test('Throws if field is not present in the schema', () => {
	const schema = new SchemaBuilder()
		.collection('test-collection', (c) => {
			c.field('id').id();
		})
		.build();

	expect(() => validatePathExistence('test.path', 'test-collection', new Set(['test-field-a']), schema)).toThrowError(
		ForbiddenError,
	);
});

test('Throws if fields are not present in the schema', () => {
	const schema = new SchemaBuilder()
		.collection('test-collection', (c) => {
			c.field('id').id();
		})
		.build();

	expect(() =>
		validatePathExistence('test.path', 'test-collection', new Set(['test-field-a', 'test-field-b']), schema),
	).toThrowError(ForbiddenError);
});

test('Returns without throwing an error if the field is present in the schema', () => {
	const schema = new SchemaBuilder()
		.collection('test-collection', (c) => {
			c.field('test-field-a').id();
		})
		.build();

	expect(() => validatePathExistence('test.path', 'test-collection', new Set(['test-field-a']), schema)).not.toThrow();
});

describe('version fields', () => {
	const schema = new SchemaBuilder()
		.collection('test-collection', (c) => {
			c.field('id').id();
		})
		.build();

	test('Returns without throwing an error for existing keys of directus_version', () => {
		expect(() =>
			validatePathExistence(
				'test.path',
				'test-collection',
				new Set(['id', 'directus_version.id', 'directus_version.name']),
				schema,
			),
		).not.toThrow();
	});

	test('Throws for keys of directus_version that do not exist', () => {
		expect(() =>
			validatePathExistence('test.path', 'test-collection', new Set(['directus_version.foo']), schema),
		).toThrowError(ForbiddenError);
	});

	test('Throws for directus_version without a key', () => {
		expect(() =>
			validatePathExistence('test.path', 'test-collection', new Set(['directus_version']), schema),
		).toThrowError(ForbiddenError);
	});
});
