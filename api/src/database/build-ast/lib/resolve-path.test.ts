import { ForbiddenError, InvalidQueryError } from '@directus/errors';
import { describe, expect, test } from 'vitest';
import type { Rules } from '../../../permissions/modules/fetch-rules/fetch-rules.js';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../../permissions/utils/create-error.js';
import { rulesFrom, schema } from '../../../test-utils/build-ast.js';
import type { BuildContext } from '../build-ast.js';
import { resolvePath } from './resolve-path.js';

const context = (rules: Rules<'read'> | null): BuildContext => ({ schema, rules });
const admin = context(null);

describe('resolvePath', () => {
	test('should record each hop and the leaf', () => {
		const path = resolvePath(admin, 'articles', ['author', 'name'], 'user', '');

		expect(path.hops).toEqual([
			{
				type: 'm2o',
				from: 'articles',
				to: 'users',
				fromKey: 'author',
				toKey: 'id',
				keyColumns: ['id'],
				cases: [],
				collectionField: null,
			},
		]);

		expect(path).toMatchObject({ field: { field: 'name' }, parts: ['author', 'name'] });
	});

	test('should limit each hop of a user path to the rows its rules allow', () => {
		const ctx = context(
			rulesFrom([
				{ collection: 'articles' },
				{ collection: 'users', permissions: { name: { _eq: 'ada' } } },
				{ collection: 'comments', permissions: { text: { _nnull: true } } },
			]),
		);

		const rules = (path: string[], mode: 'user' | 'system', usage?: 'filter' | 'related') =>
			resolvePath(ctx, 'articles', path, mode, '', usage).hops.map(({ cases }) => cases.map(({ rule }) => rule));

		expect(rules(['author', 'name'], 'user')).toEqual([[{ name: { _eq: 'ada' } }]]);
		expect(rules(['comments'], 'user')).toEqual([[{ text: { _nnull: true } }]]);
		expect(rules(['author', 'name'], 'system')).toEqual([[]]);
		expect(rules(['comments'], 'user', 'related')).toEqual([[]]);
	});

	test('should read a relational leaf from the table before it', () => {
		expect(resolvePath(admin, 'comments', ['article', 'author'], 'user', '')).toMatchObject({
			hops: [expect.objectContaining({ type: 'm2o', to: 'articles' })],
			field: { field: 'author' },
		});

		expect(resolvePath(admin, 'comments', ['article', 'item:pages'], 'user', '')).toMatchObject({
			hops: [expect.objectContaining({ type: 'm2o', to: 'articles' })],
			field: { field: 'item' },
		});
	});

	test('should append the related primary key to an alias leaf', () => {
		expect(resolvePath(admin, 'articles', ['comments'], 'user', '').field.field).toBe('id');
	});

	test.each([
		['user', createFieldsForbiddenError('author', 'users', ['nope'])],
		['system', new InvalidQueryError({ reason: 'Invalid filter key "nope" on "users"' })],
	] as const)('should throw the existence error of %s mode', (mode, error) => {
		expect(() => resolvePath(admin, 'articles', ['author', 'nope'], mode, '')).toThrow(error);
	});

	test('should refuse an a2o scope outside the allowed collections as forbidden in user mode', () => {
		expect(() => resolvePath(admin, 'articles', ['item:users', 'name'], 'user', '')).toThrow(
			createCollectionForbiddenError('item:users', 'users'),
		);
	});

	test('should keep an a2o scope outside the allowed collections in system mode', () => {
		expect(resolvePath(admin, 'articles', ['item:users', 'name'], 'system', '').hops).toMatchObject([
			{ type: 'a2o', to: 'users' },
		]);
	});

	test('should refuse a non-relational hop whatever the data', () => {
		expect(() => resolvePath(admin, 'articles', ['title', 'foo'], 'user', '')).toThrow(
			new InvalidQueryError({ reason: '"articles.title" is not a relational field' }),
		);
	});

	test('should refuse a function on a part that is not the last', () => {
		expect(() => resolvePath(admin, 'articles', ['count(tags)', 'tags_id'], 'user', '')).toThrow(
			new InvalidQueryError({ reason: 'Invalid filter key "count(tags)" on "articles"' }),
		);

		expect(() => resolvePath(admin, 'articles', ['year(author)', 'name'], 'user', '', 'column')).toThrow(
			new InvalidQueryError({ reason: 'Invalid function specified "year"' }),
		);
	});

	test('should give an unknown $FOLLOW key the existence error', () => {
		expect(() => resolvePath(admin, 'users', ['$FOLLOW(articles, nope)', 'id'], 'user', '')).toThrow(ForbiddenError);
	});

	test('should require permission on the $FOLLOW link in user mode only', () => {
		const ctx = context(rulesFrom([{ collection: 'users' }, { collection: 'articles', fields: ['id'] }]));
		const path = ['$FOLLOW(articles, author)', 'id'];

		expect(() => resolvePath(ctx, 'users', path, 'user', '')).toThrow(
			createFieldsForbiddenError('$FOLLOW(articles, author)', 'articles', ['author']),
		);

		expect(resolvePath(ctx, 'users', path, 'system', '').hops[0]!.to).toBe('articles');

		const linked = context(rulesFrom([{ collection: 'users' }, { collection: 'articles', fields: ['id', 'author'] }]));

		expect(resolvePath(linked, 'users', path, 'user', '').hops[0]!.to).toBe('articles');
	});
});
