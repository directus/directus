import { CollectionInactiveError } from '@directus/errors';
import { describe, expect, test } from 'vitest';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../../permissions/utils/create-error.js';
import { rulesFrom, schema } from '../../../test-utils/build-ast.js';
import { assertQueryable } from './assert-queryable.js';

const readArticles = rulesFrom([{ collection: 'articles' }]);

describe('assertQueryable', () => {
	test.each([
		{ name: 'an active collection with full access', options: { collection: 'users', nodePath: '' }, rules: null },
		{
			name: 'an active collection with read rules',
			options: { collection: 'users', nodePath: 'author' },
			rules: rulesFrom([{ collection: 'users' }]),
		},
		{
			name: 'an existing field with full access',
			options: { collection: 'articles', field: 'title', nodePath: '' },
			rules: null,
		},
		{
			name: 'every field when the rules allow *',
			options: { collection: 'articles', field: 'title', nodePath: '' },
			rules: readArticles,
		},
	])('should allow $name', ({ options, rules }) => {
		expect(() => assertQueryable(options, { schema, rules })).not.toThrow();
	});

	test.each([
		{
			name: 'a collection without read rules, at the given path',
			options: { collection: 'users', nodePath: 'author' },
			rules: readArticles,
			error: createCollectionForbiddenError('author', 'users'),
		},
		{
			name: 'an inactive collection',
			options: { collection: 'archive', nodePath: 'item' },
			rules: null,
			error: CollectionInactiveError,
		},
		{
			name: 'an inactive collection without read rules as forbidden, at the given path',
			options: { collection: 'archive', nodePath: 'item' },
			rules: readArticles,
			error: createCollectionForbiddenError('item', 'archive'),
		},
		{
			name: 'a missing collection as forbidden, at the given path',
			options: { collection: 'missing', nodePath: 'item' },
			rules: null,
			error: createCollectionForbiddenError('item', 'missing'),
		},
		{
			name: 'a missing field like a forbidden one, at the given path',
			options: { collection: 'articles', field: 'missing', nodePath: 'author' },
			rules: null,
			error: createFieldsForbiddenError('author', 'articles', ['missing']),
		},
		{
			name: 'a field the rules do not allow',
			options: { collection: 'articles', field: 'title', nodePath: '' },
			rules: rulesFrom([{ collection: 'articles', fields: ['id'] }]),
			error: createFieldsForbiddenError('', 'articles', ['title']),
		},
		{
			name: 'a field of an inactive collection as inactive',
			options: { collection: 'archive', field: 'title', nodePath: '' },
			rules: null,
			error: CollectionInactiveError,
		},
	])('should refuse $name', ({ options, rules, error }) => {
		expect(() => assertQueryable(options, { schema, rules })).toThrow(error);
	});
});
