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
			{ type: 'm2o', from: 'articles', to: 'users', fromKey: 'author', toKey: 'id', collectionField: null },
		]);

		expect(path).toMatchObject({ field: { field: 'name' }, parts: ['author', 'name'] });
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

	test('should refuse an a2o scope outside the allowed collections as forbidden in user mode, even for admins', () => {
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

	test('should give an unknown $FOLLOW key the existence error', () => {
		expect(() => resolvePath(admin, 'users', ['$FOLLOW(articles, nope)', 'id'], 'user', '')).toThrow(ForbiddenError);
	});

	test('should not require permission on the $FOLLOW key', () => {
		const ctx = context(rulesFrom([{ collection: 'users' }, { collection: 'articles', fields: ['id'] }]));

		expect(resolvePath(ctx, 'users', ['$FOLLOW(articles, author)', 'id'], 'user', '').hops[0]!.to).toBe('articles');
	});
});
