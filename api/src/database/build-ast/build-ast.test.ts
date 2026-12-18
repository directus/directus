import { useEnv } from '@directus/env';
import { CollectionInactiveError, InvalidQueryError } from '@directus/errors';
import type { Filter, Permission, Query } from '@directus/types';
import { describe, expect, test } from 'vitest';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../permissions/utils/create-error.js';
import { rulesFrom, schema } from '../../test-utils/build-ast.js';
import { buildAst } from './build-ast.js';

describe('buildAst', () => {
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

	test('should check existence, permission and function type', () => {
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

	test('should skip a child whose collection has no rules', () => {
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

	test('should refuse an explicitly scoped collection outside the a2o allowed collections as forbidden', () => {
		expect(() =>
			buildAst({ collection: 'articles', query: { fields: ['item:users.id'] } }, { schema, rules: null }),
		).toThrow(createCollectionForbiddenError('item:users', 'users'));
	});

	test.each(['author:users.name', 'author:users', 'comments:comments.text'])(
		'should refuse a collection scope on a field that is not an a2o (%s)',
		(field) => {
			expect(() => buildAst({ collection: 'articles', query: { fields: [field] } }, { schema, rules: null })).toThrow(
				new InvalidQueryError({ reason: 'A collection scope can only be used on a many-to-any field' }),
			);
		},
	);

	test.each([
		{ field: 'item:', scope: '' },
		{ field: 'item:.id', scope: '' },
		{ field: 'item:pages:headings.id', scope: 'pages:headings' },
	])('should refuse an a2o scope that names no single allowed collection as forbidden ($field)', ({ field, scope }) => {
		expect(() => buildAst({ collection: 'articles', query: { fields: [field] } }, { schema, rules: null })).toThrow(
			createCollectionForbiddenError(`item:${scope}`, scope),
		);
	});

	test.each([
		{ fields: ['data.a'], field: 'data' },
		{ fields: ['title:pages'], field: 'title' },
		{ fields: ['title', 'title.id'], field: 'title' },
	])('should refuse a path on a field that is not relational ($fields)', ({ fields, field }) => {
		expect(() => buildAst({ collection: 'articles', query: { fields } }, { schema, rules: null })).toThrow(
			new InvalidQueryError({ reason: `Field "${field}" in collection "articles" is not a relational field` }),
		);
	});

	test.each(['missing.id', 'missing:pages.id'])('should refuse a path whose field does not exist (%s)', (field) => {
		expect(() => buildAst({ collection: 'articles', query: { fields: [field] } }, { schema, rules: null })).toThrow(
			createFieldsForbiddenError('', 'articles', ['missing']),
		);
	});

	test.each(['data.a', 'title:pages', 'author:users.name', 'item:.id', 'item:pages:headings.id'])(
		'should refuse a malformed path on a field the user cannot query as forbidden (%s)',
		(field) => {
			const rules = rulesFrom([
				{ collection: 'articles', fields: ['id'] },
				{ collection: 'users' },
				{ collection: 'pages' },
			]);

			expect(() => buildAst({ collection: 'articles', query: { fields: [field] } }, { schema, rules })).toThrow(
				createFieldsForbiddenError('', 'articles', [field.split(/[.:]/)[0]!]),
			);
		},
	);

	test.each([
		{ fields: ['item.id', 'item:pages.title'], pages: ['id', 'title'], headings: ['id'] },
		{ fields: ['item:pages.title', 'item.id'], pages: ['title', 'id'], headings: ['id'] },
		{ fields: ['item:pages', 'item.id'], pages: ['id'], headings: ['id'] },
		{ fields: ['item:pages.title', 'item:headings.id'], pages: ['title'], headings: ['id'] },
	])(
		"should read an a2o's unscoped fields for every collection, after or before its scoped ones ($fields)",
		(input) => {
			const root = buildAst({ collection: 'articles', query: { fields: input.fields } }, { schema, rules: null });
			const { nodes } = root.relations[0]!;

			expect(nodes['pages']!.outputPaths).toEqual(input.pages.map((field) => [field]));
			expect(nodes['headings']!.outputPaths).toEqual(input.headings.map((field) => [field]));
		},
	);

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

	test.each(['*', '*.id'])('should expand %s to the allowed fields, then the aliases of allowed fields', (field) => {
		const rules = rulesFrom([{ collection: 'articles', fields: ['id', 'title', 'data'] }]);

		const root = buildAst(
			{
				collection: 'articles',
				query: {
					fields: [field],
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
		expect(root.outputPaths).toContainEqual(['headline']);
	});

	test('should leave the input query unchanged', () => {
		const query: Query = { fields: ['title', 'comments.text'], deep: { comments: { _group: ['text'] } } };
		const before = structuredClone(query);

		buildAst({ collection: 'articles', query }, { schema, rules: null });

		expect(query).toEqual(before);
	});

	test('should check every requested column and relation', () => {
		const rules = rulesFrom([{ collection: 'articles', fields: ['id', 'title'] }, { collection: 'users' }]);

		expect(() =>
			buildAst({ collection: 'articles', query: { fields: ['author.name', 'body'] } }, { schema, rules }),
		).toThrow(createFieldsForbiddenError('', 'articles', ['body']));
	});

	test('should build relations in the order of their first key', () => {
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
		).toThrow(createFieldsForbiddenError('author', 'users', ['name']));
	});

	test('should not select a count whose argument nests parentheses', () => {
		const root = buildAst(
			{ collection: 'articles', query: { fields: ['count((comments))'] } },
			{ schema, rules: null },
		);

		expect(root.columns.map((column) => column.fieldKey)).toEqual(['id']);
	});

	test('should refuse a function without an argument as a field that does not exist', () => {
		expect(() => buildAst({ collection: 'articles', query: { fields: ['year()'] } }, { schema, rules: null })).toThrow(
			createFieldsForbiddenError('', 'articles', ['year()']),
		);
	});

	test('should refuse json() without an argument as invalid syntax, like a sort on it', () => {
		expect(() => buildAst({ collection: 'articles', query: { fields: ['json()'] } }, { schema, rules: null })).toThrow(
			new InvalidQueryError({ reason: 'Invalid json() syntax' }),
		);
	});

	test('should require rules on the counted collection of a selected count', () => {
		const rules = rulesFrom([{ collection: 'articles' }]);

		expect(() =>
			buildAst({ collection: 'articles', query: { fields: ['count(comments)'] } }, { schema, rules }),
		).toThrow(createCollectionForbiddenError('comments', 'comments'));
	});

	test.each<{ name: string; query: Query }>([
		{ name: 'a selected count', query: { fields: ['count(comments)'] } },
		{ name: 'a filter on a count', query: { filter: { 'count(comments)': { _gt: 0 } } } },
		{ name: 'a sort on a count', query: { sort: ['count(comments)'] } },
	])('should refuse $name of an inactive collection, even with full access', ({ query }) => {
		const comments = { ...schema.collections['comments']!, status: 'archived' };
		const withInactive = { ...schema, collections: { ...schema.collections, comments } };

		expect(() => buildAst({ collection: 'articles', query }, { schema: withInactive, rules: null })).toThrow(
			CollectionInactiveError,
		);
	});

	test('should order columns as requested, then the o2m foreign key and the primary key', () => {
		const root = buildAst(
			{ collection: 'articles', query: { fields: ['title', 'author.name', 'comments.text'] } },
			{ schema, rules: null },
		);

		const comments = root.relations.find((child) => child.type === 'o2m')!.nodes['comments']!;

		expect(root.columns.map((column) => column.fieldKey)).toEqual(['title', 'author', 'id']);
		expect(comments.columns.map((column) => column.fieldKey)).toEqual(['text', 'article', 'id']);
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

		expect(root.columns.map(({ fieldKey, guardedBy }) => [fieldKey, guardedBy])).toEqual([
			['item', []],
			['collection', [0]],
			['id', []],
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

	test('should require rules on the collection an alias leaf points to', () => {
		const rules = rulesFrom([{ collection: 'articles' }]);
		const query: Query = { fields: ['id'], filter: { comments: { _null: true } } };

		expect(() => buildAst({ collection: 'articles', query }, { schema, rules })).toThrow(
			createCollectionForbiddenError('comments', 'comments'),
		);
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
		expect(build({ group: ['json(data, a.b)'] })).not.toThrow();
	});

	test('should refuse a relational or nested field in an aggregate or group', () => {
		const build = (query: Query) => () => buildAst({ collection: 'articles', query }, { schema, rules: null });

		const aggregateError = (field: string) =>
			new InvalidQueryError({ reason: `Can't aggregate relational field "${field}"` });

		const groupError = (field: string) =>
			new InvalidQueryError({ reason: `Can't group by relational field "${field}"` });

		expect(build({ aggregate: { max: ['author.name'] } })).toThrow(aggregateError('author.name'));
		expect(build({ aggregate: { count: ['comments'] } })).toThrow(aggregateError('comments'));
		expect(build({ aggregate: { sum: ['count(comments)'] } })).toThrow(aggregateError('count(comments)'));
		expect(build({ group: ['author.name'], aggregate: { count: ['*'] } })).toThrow(groupError('author.name'));
		expect(build({ group: ['comments'], aggregate: { count: ['*'] } })).toThrow(groupError('comments'));
		expect(build({ group: ['author'], aggregate: { max: ['rating'] } })).not.toThrow();
	});

	test('should require the link of a $FOLLOW to be readable', () => {
		const rules = rulesFrom([{ collection: 'articles' }, { collection: 'comments', fields: ['id', 'text'] }]);
		const build = (query: Query) => () => buildAst({ collection: 'articles', query }, { schema, rules });
		const error = createFieldsForbiddenError('$FOLLOW(comments, article)', 'comments', ['article']);

		expect(build({ filter: { '$FOLLOW(comments, article)': { _some: { id: { _eq: 1 } } } } })).toThrow(error);
		expect(build({ filter: { '$FOLLOW(comments, article)': { text: { _eq: 'a' } } } })).toThrow(error);
		expect(build({ sort: ['$FOLLOW(comments, article).text'] })).toThrow(error);
	});

	test('should require the collection field of an a2o to be readable with it', () => {
		const build = (rows: Partial<Permission>[], query: Query) => () =>
			buildAst({ collection: 'articles', query }, { schema, rules: rulesFrom([...rows, { collection: 'pages' }]) });

		const error = createFieldsForbiddenError('', 'articles', ['collection']);
		const itemOnly = [{ collection: 'articles', fields: ['id', 'item'] }];

		expect(build(itemOnly, { fields: ['id', 'item:pages.title'] })).toThrow(error);
		expect(build(itemOnly, { filter: { 'item:pages': { title: { _eq: 'a' } } } })).toThrow(error);
		expect(build(itemOnly, { sort: ['item:pages.title'] })).toThrow(error);

		const apart = [
			{ collection: 'articles', fields: ['id', 'item'] },
			{ collection: 'articles', permissions: { status: { _eq: 'draft' } }, fields: ['collection'] },
		];

		expect(build(apart, { fields: ['id', 'item:pages.title'] })).toThrow(error);

		const published = [
			{ collection: 'articles', fields: ['id', 'item'] },
			{ collection: 'articles', permissions: { status: { _eq: 'published' } }, fields: ['item', 'collection'] },
		];

		expect(build(published, { sort: ['item:pages.title'] })).toThrow(error);
	});

	test('should aggregate a function but refuse the json function', () => {
		const build = (query: Query) => () => buildAst({ collection: 'articles', query }, { schema, rules: null });

		expect(build({ aggregate: { max: ['year(published_on)'] } })).not.toThrow();

		for (const field of ['json(data, a)', 'json(data, a.b)']) {
			expect(build({ aggregate: { max: [field] } })).toThrow(
				new InvalidQueryError({ reason: `Can't aggregate json function "${field}"` }),
			);
		}
	});

	test('should check the permissions of a relational aggregate or group', () => {
		const rules = rulesFrom([
			{ collection: 'articles', fields: ['id', 'rating', 'author'] },
			{ collection: 'users', fields: ['id'] },
			{ collection: 'users', permissions: { name: { _nnull: true } }, fields: ['name'] },
		]);

		const build = (query: Query) => () => buildAst({ collection: 'articles', query }, { schema, rules });
		const titleError = createFieldsForbiddenError('', 'articles', ['title']);

		expect(build({ aggregate: { max: ['author.name'] } })).toThrow(
			createFieldsForbiddenError('author', 'users', ['name']),
		);

		expect(build({ aggregate: { max: ['author.id'], sum: ['title'] } })).toThrow(titleError);
		expect(build({ group: ['author.id'], aggregate: { sum: ['title'] } })).toThrow(titleError);
	});

	test('should only sort a grouped query by a group field or an aggregate', () => {
		const build = (query: Query) => () => buildAst({ collection: 'articles', query }, { schema, rules: null });
		const group = { group: ['status'], aggregate: { count: ['*'] } };

		expect(build({ ...group, sort: ['title'] })).toThrow(
			new InvalidQueryError({ reason: `Can't sort a grouped query by "title", which isn't grouped or aggregated` }),
		);

		expect(build({ ...group, sort: ['-status', 'count'] })).not.toThrow();
	});

	test('should drop the sort of a nested aggregate without a group', () => {
		const root = buildAst(
			{
				collection: 'articles',
				query: { fields: ['comments.id'], deep: { comments: { _aggregate: { count: ['*'] } } } },
			},
			{ schema, rules: null },
		);

		expect(root.relations[0]!.nodes['comments']!.query.sort).toBeNull();
	});

	test('should require an aggregated field to be allowed on every item', () => {
		const rules = rulesFrom([
			{ collection: 'articles', fields: ['id', 'status'] },
			{ collection: 'articles', permissions: { status: { _eq: 'published' } }, fields: ['rating'] },
		]);

		const build = (query: Query) => () => buildAst({ collection: 'articles', query }, { schema, rules });

		expect(build({ aggregate: { sum: ['rating'] } })).toThrow(createFieldsForbiddenError('', 'articles', ['rating']));
		expect(build({ aggregate: { count: ['*'], max: ['status'] } })).not.toThrow();
	});

	test('should limit an aggregate to the rules that grant its fields', () => {
		const rules = rulesFrom([
			{ collection: 'articles', permissions: { status: { _eq: 'published' } } },
			{ collection: 'articles', permissions: { status: { _eq: 'draft' } }, fields: [] },
		]);

		const build = (query: Query) => buildAst({ collection: 'articles', query }, { schema, rules });

		expect(build({ aggregate: { sum: ['rating'] } }).cases.map(({ rule }) => rule)).toEqual([
			{ status: { _eq: 'published' } },
		]);
	});
});
