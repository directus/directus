import { useEnv } from '@directus/env';
import { CollectionInactiveError, InvalidQueryError } from '@directus/errors';
import type { Filter, Query } from '@directus/types';
import { describe, expect, test } from 'vitest';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../permissions/utils/create-error.js';
import { rulesFrom, schema } from '../../test-utils/build-ast.js';
import { buildAst } from './build-ast.js';

describe('buildAst', () => {
	test("should expand * to the allowed fields in the rules' order", () => {
		const root = buildAst(
			{ collection: 'articles', query: {} },
			{ schema, rules: rulesFrom([{ collection: 'articles', fields: ['title', 'id'] }]) },
		);

		expect(root.columns.filter((column) => !column.injected).map((column) => column.fieldKey)).toEqual(['title', 'id']);
	});

	test('should record what each row keeps, in output order', () => {
		const root = buildAst(
			{
				collection: 'articles',
				query: {
					fields: ['headline', 'author.name', 'year(published_on)', 'json(data, a)', 'id'],
					alias: { headline: 'title' },
				},
			},
			{ schema, rules: null },
		);

		expect(root.outputPaths).toEqual([['headline'], ['author'], ['published_on_year'], ['data_a_json'], ['id']]);
	});

	test('should record the aggregate functions after the fields, one without a field included', () => {
		const root = buildAst(
			{ collection: 'articles', query: { group: ['status'], aggregate: { sum: ['rating'], count: [] } } },
			{ schema, rules: null },
		);

		expect(root.outputPaths).toEqual([['status'], ['sum'], ['count']]);
	});

	test('should record the PayloadService alias map with json aliases', () => {
		const root = buildAst(
			{ collection: 'articles', query: { fields: ['t', 'json(data, a.b)'], alias: { t: 'title' } } },
			{ schema, rules: null },
		);

		expect(root.aliasMap).toEqual({ t: 'title', data_a_b_json: 'json(data, a.b)' });
	});

	test('should check existence before permission before function type', () => {
		const rules = rulesFrom([{ collection: 'articles', fields: ['id', 'title'] }]);

		const build = (fields: string[]) => () =>
			buildAst({ collection: 'articles', query: { fields } }, { schema, rules });

		expect(build(['nope'])).toThrow(createFieldsForbiddenError('', 'articles', ['nope']));
		expect(build(['year(published_on)'])).toThrow(createFieldsForbiddenError('', 'articles', ['published_on']));
		expect(build(['year(title)'])).toThrow(new InvalidQueryError({ reason: 'Invalid function specified "year"' }));
	});

	test('should still check existence and types for admins', () => {
		const build = (fields: string[]) => () =>
			buildAst({ collection: 'articles', query: { fields } }, { schema, rules: null });

		expect(build(['nope'])).toThrow(createFieldsForbiddenError('', 'articles', ['nope']));
		expect(build(['year(title)'])).toThrow(InvalidQueryError);
	});

	test('should refuse an inactive collection the user has no rules for', () => {
		expect(() => buildAst({ collection: 'archive', query: {} }, { schema, rules: rulesFrom([]) })).toThrow(
			createCollectionForbiddenError('', 'archive'),
		);
	});

	test('should apply the default limit and sort', () => {
		const rules = rulesFrom([{ collection: 'articles' }]);
		const root = buildAst({ collection: 'articles', query: {} }, { schema, rules });

		expect(root.query.limit).toBe(Number(useEnv()['QUERY_LIMIT_DEFAULT']));
		expect(root.query.sort?.map(({ raw }) => raw)).toEqual(['id']);
	});

	test('should not mutate the query', () => {
		const query: Query = { fields: ['title'], filter: { title: { _eq: 'a' } }, deep: { comments: { _limit: 1 } } };
		const copy = structuredClone(query);
		buildAst({ collection: 'articles', query }, { schema, rules: null });

		expect(query).toEqual(copy);
	});

	test('should skip a child whose collection has no rules before checking the parent field', () => {
		const rules = rulesFrom([{ collection: 'articles', fields: ['id', 'title'] }]);

		const root = buildAst({ collection: 'articles', query: { fields: ['title', 'comments.text'] } }, { schema, rules });

		expect(root.relations).toEqual([]);
		expect(root.columns.map((column) => column.fieldKey)).toContain('title');
	});

	test('should refuse an explicitly scoped a2o collection that is inactive', () => {
		expect(() =>
			buildAst({ collection: 'articles', query: { fields: ['item:archive.id'] } }, { schema, rules: null }),
		).toThrow(CollectionInactiveError);
	});

	test.each([
		{ name: 'missing', scope: 'missing' },
		{ name: 'unreadable', scope: 'pages' },
		{ name: 'inactive and unreadable', scope: 'archive' },
	])('should refuse an explicitly scoped a2o collection that is $name as forbidden', ({ scope }) => {
		const rules = rulesFrom([{ collection: 'articles' }]);

		expect(() =>
			buildAst({ collection: 'articles', query: { fields: [`item:${scope}.id`] } }, { schema, rules }),
		).toThrow(createCollectionForbiddenError(`item:${scope}`, scope));
	});

	test('should refuse an explicitly scoped collection outside the a2o allowed collections as forbidden, even for admins', () => {
		expect(() =>
			buildAst({ collection: 'articles', query: { fields: ['item:users.id'] } }, { schema, rules: null }),
		).toThrow(createCollectionForbiddenError('item:users', 'users'));
	});

	test('should leave out the a2o collections a scoped query does not name when they are inactive or unreadable', () => {
		const rules = rulesFrom([{ collection: 'articles' }, { collection: 'pages' }]);
		const root = buildAst({ collection: 'articles', query: { fields: ['item:pages.title'] } }, { schema, rules });

		expect(Object.keys(root.relations[0]!.nodes)).toEqual(['pages']);
	});

	test('should limit a2o nodes to active collections with rules', () => {
		const rules = rulesFrom([{ collection: 'articles' }, { collection: 'pages' }]);
		const root = buildAst({ collection: 'articles', query: { fields: ['item.*'] } }, { schema, rules });

		expect(Object.keys(root.relations[0]!.nodes)).toEqual(['pages']);
	});

	test('should expand * to the allowed fields, then the aliases of allowed fields', () => {
		const rules = rulesFrom([{ collection: 'articles', fields: ['id', 'title', 'data'] }]);

		const root = buildAst(
			{
				collection: 'articles',
				query: {
					fields: ['*'],
					alias: { headline: 'title', secret: 'body', snippet: 'json(data, a)', broken: 'json(body)' },
				},
			},
			{ schema, rules },
		);

		expect(root.outputPaths).toEqual([['id'], ['title'], ['data'], ['headline'], ['snippet']]);
	});

	test('should expand *.rest through an alias of a relational field', () => {
		const root = buildAst(
			{ collection: 'articles', query: { fields: ['*.id'], alias: { writer: 'author', headline: 'title' } } },
			{ schema, rules: null },
		);

		expect(root.relations.map((relation) => relation.fieldKey)).toContain('writer');
		expect(root.columns.find((column) => column.fieldKey === 'headline')).toMatchObject({ injected: false });
	});

	test('should leave the input query unchanged', () => {
		const query: Query = { fields: ['title', 'comments.text'], deep: { comments: { _group: ['text'] } } };
		const before = structuredClone(query);

		buildAst({ collection: 'articles', query }, { schema, rules: null });

		expect(query).toEqual(before);
	});

	test('should check every requested column before any relation', () => {
		const rules = rulesFrom([{ collection: 'articles', fields: ['id', 'title'] }, { collection: 'users' }]);

		expect(() =>
			buildAst({ collection: 'articles', query: { fields: ['author.name', 'body'] } }, { schema, rules }),
		).toThrow(createFieldsForbiddenError('', 'articles', ['body']));
	});

	test('should build relations in the order of their first relational key', () => {
		const rules = rulesFrom([
			{ collection: 'articles' },
			{ collection: 'comments', fields: ['id'] },
			{ collection: 'users', fields: ['id'] },
		]);

		expect(() =>
			buildAst(
				{ collection: 'articles', query: { fields: ['author', 'comments.text', 'author.name'] } },
				{ schema, rules },
			),
		).toThrow(createFieldsForbiddenError('comments', 'comments', ['text']));
	});

	test('should not select a count whose argument nests parentheses', () => {
		const root = buildAst(
			{ collection: 'articles', query: { fields: ['count((comments))'] } },
			{ schema, rules: null },
		);

		expect(root.columns.map((column) => column.fieldKey)).toEqual(['id']);
	});

	test('should require rules on the counted collection of a selected count', () => {
		const rules = rulesFrom([{ collection: 'articles' }]);

		expect(() =>
			buildAst({ collection: 'articles', query: { fields: ['count(comments)'] } }, { schema, rules }),
		).toThrow(createCollectionForbiddenError('comments', 'comments'));
	});

	test('should order columns and mark injected ones', () => {
		const root = buildAst(
			{ collection: 'articles', query: { fields: ['title', 'author.name', 'comments.text'] } },
			{ schema, rules: null },
		);

		const comments = root.relations.find((child) => child.type === 'o2m')!.nodes['comments']!;

		expect(root.columns.map((column) => [column.fieldKey, column.injected])).toEqual([
			['title', false],
			['author', true],
			['id', true],
		]);

		expect(comments.columns.map((column) => [column.fieldKey, column.injected])).toEqual([
			['text', false],
			['article', true],
			['id', true],
		]);
	});

	test('should select a field an a2o child also needs as requested, under its rules', () => {
		const rules = rulesFrom([
			{ collection: 'articles', permissions: { status: { _eq: 'a' } }, fields: ['item', 'collection'] },
			{ collection: 'articles', fields: ['id'] },
			{ collection: 'pages' },
		]);

		const root = buildAst(
			{ collection: 'articles', query: { fields: ['item:pages.title', 'collection'] } },
			{ schema, rules },
		);

		expect(root.columns.map(({ fieldKey, injected, guardedBy }) => [fieldKey, injected, guardedBy])).toEqual([
			['item', true, []],
			['collection', false, [0]],
			['id', true, []],
		]);
	});

	test('should resolve the default sort', () => {
		const root = buildAst({ collection: 'articles', query: {} }, { schema, rules: null });

		expect(root.query.sort).toEqual([
			{
				raw: 'id',
				order: 'asc',
				path: expect.objectContaining({ field: expect.objectContaining({ field: 'id' }), hops: [] }),
			},
		]);
	});

	test('should de-duplicate the requested fields', () => {
		const root = buildAst({ collection: 'articles', query: { fields: ['title', 'title'] } }, { schema, rules: null });

		expect(root.outputPaths).toEqual([['title']]);
	});

	test('should replace the fields with the group and sort by its first field', () => {
		const root = buildAst(
			{ collection: 'articles', query: { fields: ['title'], group: ['status'], aggregate: { count: ['*'] } } },
			{ schema, rules: null },
		);

		expect(root.outputPaths).toEqual([['status'], ['count']]);
		expect(root.query.sort?.map(({ raw }) => raw)).toEqual(['status']);
	});

	test('should drop the fields and the sort of an aggregate without a group, leaving the query unchanged', () => {
		const query: Query = { fields: ['title'], sort: ['title'], aggregate: { count: ['*'] } };
		const root = buildAst({ collection: 'articles', query }, { schema, rules: null });

		expect(root.columns).toEqual([]);
		expect(root.query.sort).toBeNull();
		expect(query).toEqual({ fields: ['title'], sort: ['title'], aggregate: { count: ['*'] } });
	});

	test('should check a nested deep filter', () => {
		expect(() =>
			buildAst(
				{
					collection: 'articles',
					query: { fields: ['comments.text'], deep: { comments: { _filter: { text: { _gt_nope: 1 } } as Filter } } },
				},
				{ schema, rules: null },
			),
		).toThrow(InvalidQueryError);
	});

	test("should append the system query's filter without checking field access", () => {
		const rules = rulesFrom([{ collection: 'articles', fields: ['id'] }]);

		const root = buildAst(
			{
				collection: 'articles',
				query: { filter: { id: { _eq: 1 } } },
				systemQuery: { filter: { title: { _eq: 'a' } } },
			},
			{ schema, rules },
		);

		expect(root.query.filter).toEqual([
			expect.objectContaining({ kind: 'conditional', operator: '_eq', value: 1 }),
			expect.objectContaining({ kind: 'conditional', operator: '_eq', value: 'a' }),
		]);

		expect(() =>
			buildAst({ collection: 'articles', query: { filter: { title: { _eq: 'a' } } } }, { schema, rules }),
		).toThrow(createFieldsForbiddenError('', 'articles', ['title']));
	});

	test('should resolve the search of a node, nested ones included', () => {
		const root = buildAst(
			{
				collection: 'articles',
				query: { fields: ['id', 'comments.id'], search: 'a', deep: { comments: { _search: 'b' } } },
			},
			{ schema, rules: null },
		);

		expect(root.query.search).toMatchObject({ query: 'a', cases: [] });
		expect(root.relations[0]!.nodes['comments']!.query.search).toMatchObject({ query: 'b' });
	});

	test('should not require rules on the collection an alias leaf points to', () => {
		const rules = rulesFrom([{ collection: 'articles' }]);
		const query: Query = { fields: ['id'], filter: { comments: { _null: true } } };

		expect(() => buildAst({ collection: 'articles', query }, { schema, rules })).not.toThrow();
	});

	test('should throw the scope error for an unscoped a2o hop and the function error for a sort function', () => {
		const build = (query: Query) => () => buildAst({ collection: 'articles', query }, { schema, rules: null });

		expect(build({ filter: { item: { title: { _eq: 'a' } } } as Filter })).toThrow(
			new InvalidQueryError({
				reason: 'You have to provide a collection scope when sorting or filtering on a many-to-any item',
			}),
		);

		expect(build({ sort: ['year(title)'] })).toThrow(
			new InvalidQueryError({ reason: 'Invalid function specified "year"' }),
		);

		expect(build({ group: ['year(title)'] })).toThrow(
			new InvalidQueryError({ reason: 'Invalid function specified "year"' }),
		);
	});

	test('should refuse json() in a filter and accept it in group', () => {
		const build = (query: Query) => () => buildAst({ collection: 'articles', query }, { schema, rules: null });

		expect(build({ filter: { 'json(data, a)': { _eq: 'x' } } as Filter })).toThrow(
			new InvalidQueryError({ reason: 'Invalid filter key "json(data, a)" on "articles"' }),
		);

		expect(build({ filter: { comments: { 'json(data, a)': { _eq: 'x' } } } as Filter })).toThrow(
			new InvalidQueryError({ reason: 'Invalid filter key "json(data, a)" on "comments"' }),
		);

		expect(build({ group: ['json(data, a)'] })).not.toThrow();
	});
});
