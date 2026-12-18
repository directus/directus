import { InvalidQueryError } from '@directus/errors';
import type { Filter } from '@directus/types';
import { describe, expect, test } from 'vitest';
import type { Rules } from '../../../permissions/modules/fetch-rules/fetch-rules.js';
import { createCollectionForbiddenError } from '../../../permissions/utils/create-error.js';
import { rulesFrom, schema } from '../../../test-utils/build-ast.js';
import type { BuildContext } from '../build-ast.js';
import { resolveFilter } from './resolve-filter.js';

const context = (rules: Rules<'read'> | null): BuildContext => ({ schema, rules });
const admin = context(null);

describe('resolveFilter', () => {
	test('should check every _or branch next to {}', () => {
		expect(() =>
			resolveFilter(admin, 'articles', { _or: [{}, { title: { _gt_nope: 1 } }] } as Filter, 'user', ''),
		).toThrow(InvalidQueryError);
	});

	const placementError = (operator: string) =>
		new InvalidQueryError({
			reason: `"${operator}" can only be used on an o2m or o2a field, reached through m2o and a2o fields`,
		});

	test('should resolve _some after an m2o, keeping the m2o as its prefix', () => {
		const filter = { author: { '$FOLLOW(articles, author)': { _some: { title: { _eq: 'a' } } } } };

		expect(resolveFilter(admin, 'articles', filter, 'user', '')).toEqual([
			expect.objectContaining({
				kind: 'relational',
				prefix: { parts: ['author'], hops: [expect.objectContaining({ type: 'm2o', to: 'users' })] },
				hop: expect.objectContaining({ type: 'o2m', from: 'users', to: 'articles' }),
			}),
		]);
	});

	test('should resolve _none after a scoped a2o', () => {
		const filter = { 'item:pages': { '$FOLLOW(articles, item, collection)': { _none: { title: { _eq: 'a' } } } } };

		expect(resolveFilter(admin, 'articles', filter, 'user', '')).toEqual([
			{
				kind: 'not',
				filter: expect.objectContaining({
					kind: 'relational',
					prefix: { parts: ['item:pages'], hops: [expect.objectContaining({ type: 'a2o', to: 'pages' })] },
					hop: expect.objectContaining({ type: 'o2a', from: 'pages', to: 'articles' }),
				}),
			},
		]);
	});

	test('should refuse _some on an m2o', () => {
		expect(() => resolveFilter(admin, 'articles', { author: { _some: { id: { _eq: 1 } } } }, 'user', '')).toThrow(
			placementError('_some'),
		);
	});

	test('should wrap an o2m before a _none in _some', () => {
		const filter = { comments: { article: { comments: { _none: { id: { _eq: 1 } } } } } };

		expect(resolveFilter(admin, 'articles', filter, 'user', '')).toEqual([
			expect.objectContaining({
				kind: 'relational',
				filter: [{ kind: 'not', filter: expect.objectContaining({ kind: 'relational' }) }],
			}),
		]);
	});

	const relationalFilters = ['comments', '$FOLLOW(comments, article)'].flatMap((key) =>
		[{ text: { _eq: 'a' } }, { _some: { text: { _eq: 'a' } } }, { _none: { text: { _eq: 'a' } } }].map(
			(value): [Filter, string] => [{ [key]: value }, key],
		),
	);

	test.each<[Filter, string]>([...relationalFilters, [{ 'count(comments)': { _gt: 0 } }, 'comments']])(
		'should refuse %j through a collection without rules',
		(filter, nodePath) => {
			const ctx = context(rulesFrom([{ collection: 'articles' }]));

			expect(() => resolveFilter(ctx, 'articles', filter, 'user', '')).toThrow(
				createCollectionForbiddenError(nodePath, 'comments'),
			);
		},
	);

	test('should check conceal and cast numbers', () => {
		expect(() => resolveFilter(admin, 'users', { password: { _contains: 'a' } }, 'user', '')).toThrow(
			new InvalidQueryError({ reason: 'Field with "conceal" special does not allow the "_contains" filter operator' }),
		);

		expect(resolveFilter(admin, 'articles', { rating: { _eq: '5' } } as Filter, 'user', '')).toMatchObject([
			{ kind: 'conditional', operator: '_eq', value: 5 },
		]);
	});

	test('should keep the conditions after an o2m on the same related item', () => {
		const resolved = resolveFilter(
			admin,
			'articles',
			{ comments: { _and: [{ text: { _eq: 'a' } }, { id: { _gt: 1 } }] } } as Filter,
			'user',
			'',
		);

		expect(resolved).toEqual([
			expect.objectContaining({
				kind: 'relational',
				filter: [expect.objectContaining({ kind: 'logical', operator: '_and' })],
			}),
		]);
	});

	test('should check and keep every key of a multi-key entry', () => {
		expect(() => resolveFilter(admin, 'articles', { title: { _eq: 'a', _gt_nope: 1 } } as Filter, 'user', '')).toThrow(
			InvalidQueryError,
		);

		expect(resolveFilter(admin, 'articles', { title: { _neq: 'a', _nnull: true } }, 'user', '')).toEqual([
			{
				kind: 'logical',
				operator: '_and',
				filters: [
					[{ kind: 'not', filter: expect.objectContaining({ kind: 'conditional', operator: '_eq', value: 'a' }) }],
					[{ kind: 'not', filter: expect.objectContaining({ kind: 'conditional', operator: '_null' }) }],
				],
			},
		]);
	});

	test('should drop the parts of a permission rule that hold no condition', () => {
		expect(
			resolveFilter(admin, 'articles', { _or: [{ title: {} }, { author: { _and: [] } }] } as Filter, 'system', ''),
		).toEqual([]);

		expect(
			resolveFilter(admin, 'articles', { _and: [{ title: {} }, { status: { _eq: 'a' } }] } as Filter, 'system', ''),
		).toEqual([expect.objectContaining({ kind: 'conditional', operator: '_eq', value: 'a' })]);
	});

	test('should read a key starting with _ as an operator', () => {
		expect(() => resolveFilter(admin, 'underscored', { _id: { _eq: 1 } }, 'user', '')).toThrow(
			new InvalidQueryError({ reason: '"integer" field type does not contain the "_id" filter operator' }),
		);
	});

	test('should map operators onto plan operators', () => {
		expect(resolveFilter(admin, 'articles', { title: { _nicontains: 'A' } }, 'user', '')).toEqual([
			{
				kind: 'not',
				filter: expect.objectContaining({ kind: 'conditional', operator: '_contains', insensitive: true, value: 'A' }),
			},
		]);

		expect(resolveFilter(admin, 'articles', { title: { _eq: null } } as Filter, 'user', '')).toEqual([
			expect.objectContaining({ kind: 'conditional', operator: '_null', value: null }),
		]);

		expect(resolveFilter(admin, 'articles', { rating: { _nin: ['1', '2'] } } as Filter, 'user', '')).toEqual([
			{ kind: 'not', filter: expect.objectContaining({ kind: 'conditional', operator: '_in', value: [1, 2] }) },
		]);
	});

	test('should resolve _none as a negated relational entry', () => {
		expect(resolveFilter(admin, 'articles', { comments: { _none: { text: { _eq: 'a' } } } }, 'user', '')).toEqual([
			{ kind: 'not', filter: expect.objectContaining({ kind: 'relational' }) },
		]);
	});
});
