import { useEnv } from '@directus/env';
import type { FieldOverview, Filter, Permission, Query } from '@directus/types';
import { describe, expect, test } from 'vitest';
import { rulesFrom, schema } from '../../test-utils/build-ast.js';
import { buildAst } from '../build-ast/build-ast.js';
import { buildCountNode } from '../build-ast/build-count-node.js';
import { buildFlagsNode } from '../build-ast/build-flags-node.js';
import { generateJoinAlias, generateRelationalQueryAlias } from './lib/generate-alias.js';
import type { ReadExpr } from './lib/plan-expr.js';
import type { ReadSelect } from './lib/plan-statement.js';
import type { ReadWhereEntry } from './lib/plan-where.js';
import { planRead } from './plan-read.js';

const plan = (collection: string, query: Query, rows: Partial<Permission>[] | null = null) =>
	planRead(buildAst({ collection, query }, { schema, rules: rows ? rulesFrom(rows) : null }));

const column = (table: string, field: string) =>
	expect.objectContaining({ kind: 'column', table, field: expect.objectContaining({ field }) });

const itemRule = { status: { _eq: 'published' } };

describe('planRead', () => {
	test('should read the root node from its own table', () => {
		const { root } = plan('articles', { fields: ['title'] });

		expect(root).toMatchObject({ child: null, nested: [], node: expect.objectContaining({ collection: 'articles' }) });
		expect(root.statement.source).toEqual({ collection: 'articles', alias: 'articles' });
	});

	test('should select the columns in order under their output names', () => {
		const { root } = plan('articles', {
			fields: ['t', 'year(published_on)', 'json(data, a.b)'],
			alias: { t: 'title' },
		});

		expect(root.statement.select.map((select) => select.kind === 'expr' && select.as)).toEqual([
			't',
			'published_on_year',
			'data_a_b_json',
			'id',
		]);
	});

	test('should select a geometry column as text', () => {
		const { root } = plan('places', { fields: ['location'] });

		expect(root.statement.select[0]).toEqual({
			kind: 'expr',
			expr: { kind: 'geometry', table: 'places', field: expect.objectContaining({ field: 'location' }) },
			as: 'location',
		});
	});

	test('should keep the node pagination and order by its sort', () => {
		const { root } = plan('articles', { fields: ['title'], sort: ['-title'], limit: 5, offset: 2, page: 3 });

		expect(root.statement.pagination).toEqual({ limit: 5, offset: 2, page: 3 });
		expect(root.statement.order).toEqual([{ expr: column('articles', 'title'), order: 'desc', as: null }]);
	});

	test('should alias a join by the first path that reaches it, sort first', () => {
		const { root } = plan('articles', {
			fields: ['id'],
			sort: ['author.name'],
			filter: { author: { id: { _eq: 1 } } },
		});

		const alias = generateJoinAlias('articles', ['author', 'name'], 'm2o');

		expect(root.statement.joins).toEqual([
			{
				source: { collection: 'users', alias },
				on: [
					{
						kind: 'columns',
						left: { table: 'articles', column: 'author' },
						right: { table: alias, column: 'id' },
						cast: null,
					},
				],
			},
		]);

		expect(root.statement.where).toEqual([
			{ kind: 'conditional', expr: column(alias, 'id'), operator: '_eq', value: 1 },
		]);
	});

	test('should join an a2o hop on its scope', () => {
		const { root } = plan('articles', { fields: ['id'], filter: { 'item:pages': { title: { _eq: 'a' } } } });
		const alias = generateJoinAlias('articles', ['item:pages', 'title'], 'a2o');

		expect(root.statement.joins[0]!.on).toEqual([
			{ kind: 'value', column: { table: 'articles', column: 'collection' }, value: 'pages' },
			{
				kind: 'columns',
				left: { table: 'articles', column: 'item' },
				right: { table: alias, column: 'id' },
				cast: 'right',
			},
		]);
	});

	test('should alias a self-referencing join apart from the root', () => {
		const { root } = plan('categories', { fields: ['id'], filter: { parent: { name: { _eq: 'a' } } } });

		expect(root.statement.joins[0]!.source).toEqual({
			collection: 'categories',
			alias: generateJoinAlias('categories', ['parent', 'name'], 'm2o'),
		});
	});

	test('should read a relational leaf from its parent without joining it', () => {
		const { root } = plan('comments', { fields: ['id'], filter: { article: { author: { _eq: 1 } } } });
		const articles = generateJoinAlias('comments', ['article', 'author'], 'm2o');

		expect(root.statement.joins.map((join) => join.source)).toEqual([{ collection: 'articles', alias: articles }]);

		expect(root.statement.where).toEqual([
			{ kind: 'conditional', expr: column(articles, 'author'), operator: '_eq', value: 1 },
		]);
	});

	test('should keep groups and entries in key order', () => {
		const { root } = plan('articles', {
			fields: ['id'],
			filter: { _or: [{ title: { _eq: 'a' }, rating: { _gt: 1 } }, { status: { _null: true } }] },
		});

		expect(root.statement.where).toEqual([
			{
				kind: 'logical',
				operator: '_or',
				filters: [
					[
						{
							kind: 'logical',
							operator: '_and',
							filters: [
								[{ kind: 'conditional', expr: column('articles', 'title'), operator: '_eq', value: 'a' }],
								[{ kind: 'conditional', expr: column('articles', 'rating'), operator: '_gt', value: 1 }],
							],
						},
					],
					[{ kind: 'conditional', expr: column('articles', 'status'), operator: '_null', value: true }],
				],
			},
		]);
	});

	test('should drop a user _or holding {}, joins included', () => {
		const { root } = plan('articles', { fields: ['id'], filter: { _or: [{}, { author: { name: { _eq: 'a' } } }] } });

		expect(root.statement).toMatchObject({ joins: [], where: [] });
	});

	test('should keep a user _or whose entry has no operator, without its join', () => {
		const { root } = plan('articles', {
			fields: ['id'],
			filter: { _or: [{ author: { name: {} } }, { status: { _eq: 'a' } }] },
		});

		expect(root.statement.joins).toEqual([]);

		expect(root.statement.where).toEqual([
			{
				kind: 'logical',
				operator: '_or',
				filters: [
					[{ kind: 'logical', operator: '_and', filters: [] }],
					[{ kind: 'conditional', expr: column('articles', 'status'), operator: '_eq', value: 'a' }],
				],
			},
		]);
	});

	test('should read a rule that holds no condition as granting every item', () => {
		const { root } = plan('articles', { fields: ['id'] }, [
			{ collection: 'articles', permissions: { _and: [{ title: {} }] } as Filter, fields: ['*'] },
		]);

		expect(root.statement.where).toEqual([]);
	});

	test('should plan _some as an aliased subquery without a join', () => {
		const { root } = plan('articles', { fields: ['id'], filter: { comments: { _some: { text: { _eq: 'a' } } } } });
		const entry = root.statement.where[0] as Extract<ReadWhereEntry, { kind: 'relational' }>;
		const { alias } = entry.statement.source;

		expect(root.statement.joins).toEqual([]);

		expect(entry).toMatchObject({
			kind: 'relational',
			key: { kind: 'ref', ref: { table: 'articles', column: 'id' } },
		});

		expect(entry.statement.source.collection).toBe('comments');
		expect(alias).not.toBe('comments');

		expect(entry.statement.where).toEqual([
			{
				kind: 'conditional',
				expr: { kind: 'ref', ref: { table: alias, column: 'article' } },
				operator: '_nnull',
				value: true,
			},
			{ kind: 'conditional', expr: column(alias, 'text'), operator: '_eq', value: 'a' },
		]);
	});

	test("should apply the related collection's rules inside the subquery", () => {
		const { root } = plan('articles', { fields: ['id'], filter: { comments: { _none: { text: { _eq: 'a' } } } } }, [
			{ collection: 'articles', permissions: { status: { _eq: 'published' } } },
			{ collection: 'comments', permissions: { text: { _neq: 'x' } } },
		]);

		const [and] = root.statement.where as [Extract<ReadWhereEntry, { kind: 'logical' }>];
		const none = and.filters[0]![0] as Extract<ReadWhereEntry, { kind: 'not' }>;
		const entry = none.filter as Extract<ReadWhereEntry, { kind: 'relational' }>;

		expect(none.nullable).toBeNull();
		const { alias } = entry.statement.source;

		expect(entry.statement.where[1]).toEqual({
			kind: 'logical',
			operator: '_and',
			filters: [
				[{ kind: 'conditional', expr: column(alias, 'text'), operator: '_eq', value: 'a' }],
				[
					{
						kind: 'logical',
						operator: '_or',
						filters: [
							[
								{
									kind: 'not',
									filter: { kind: 'conditional', expr: column(alias, 'text'), operator: '_eq', value: 'x' },
									nullable: column(alias, 'text'),
								},
							],
						],
					},
				],
			],
		});
	});

	test('should plan _some with an empty sub-filter as a subquery of the related keys', () => {
		const { where } = plan('articles', { fields: ['id'], filter: { comments: { _some: {} } } }).root.statement;
		const entry = where[0] as Extract<ReadWhereEntry, { kind: 'relational' }>;

		expect(where).toHaveLength(1);
		expect(entry).toMatchObject({ kind: 'relational' });
		expect(entry.statement.where).toEqual([expect.objectContaining({ kind: 'conditional', operator: '_nnull' })]);
	});

	test('should read an operator on an o2m field as _some or _none, without a join', () => {
		const { statement } = plan('articles', { fields: ['id'], filter: { comments: { _null: true } } }).root;

		expect(statement.joins).toEqual([]);

		expect(statement.where).toEqual([
			{ kind: 'not', filter: expect.objectContaining({ kind: 'relational' }), nullable: null },
		]);
	});

	test('should ask a rule with an empty _some for related items', () => {
		const { where } = plan('articles', { fields: ['id'] }, [
			{ collection: 'articles', permissions: { comments: { _some: {} } }, fields: ['*'] },
			{ collection: 'comments', fields: ['*'] },
		]).root.statement;

		expect(where).toMatchObject([{ kind: 'logical', operator: '_or', filters: [[{ kind: 'relational' }]] }]);
	});

	test('should join the m2o before a _some and match the joined key', () => {
		const { root } = plan('articles', {
			fields: ['id'],
			filter: { author: { '$FOLLOW(articles, author)': { _some: { title: { _eq: 'a' } } } } },
		});

		const users = root.statement.joins[0]!.source;

		expect(users.collection).toBe('users');

		expect(root.statement.where[0]).toMatchObject({
			kind: 'relational',
			key: { kind: 'ref', ref: { table: users.alias, column: 'id' } },
			statement: { source: { collection: 'articles' } },
		});
	});

	test('should name the subquery of a _some by the table it hangs from', () => {
		const children = { _some: { name: { _eq: 'a' } } };

		const { root } = plan('categories', {
			fields: ['id'],
			filter: { _and: [{ children }, { parent: { children } }] },
		});

		const [{ filters }] = root.statement.where as [Extract<ReadWhereEntry, { kind: 'logical' }>];

		const aliases = filters.map(
			(where) => (where[0] as Extract<ReadWhereEntry, { kind: 'relational' }>).statement.source.alias,
		);

		expect(new Set(aliases).size).toBe(2);
	});

	test('should cast the key of an o2a _some', () => {
		const { root } = plan('pages', {
			fields: ['id'],
			filter: { '$FOLLOW(articles, item, collection)': { _some: { title: { _eq: 'a' } } } },
		});

		expect(root.statement.where[0]).toMatchObject({
			kind: 'relational',
			key: { kind: 'castKey', ref: { table: 'pages', column: 'id' } },
			statement: { select: [{ kind: 'expr', expr: { kind: 'ref' }, as: 'item' }] },
		});
	});

	describe('an a2o key column without a text type', () => {
		const uuidSchema = structuredClone(schema);
		uuidSchema.collections['articles']!.fields['item']!.type = 'uuid';

		const planUuid = (collection: string, query: Query) =>
			planRead(buildAst({ collection, query }, { schema: uuidSchema, rules: null }));

		test('should cast both keys of an a2o join', () => {
			const { root } = planUuid('articles', { fields: ['id'], filter: { 'item:pages': { title: { _eq: 'a' } } } });

			expect(root.statement.joins[0]!.on[1]).toMatchObject({
				kind: 'columns',
				left: { table: 'articles', column: 'item' },
				cast: 'both',
			});
		});

		test('should cast both keys of an o2a join', () => {
			const { root } = planUuid('pages', { fields: ['id'], sort: ['$FOLLOW(articles, item, collection).title'] });

			expect(root.statement.joins[0]!.on[1]).toMatchObject({
				kind: 'columns',
				left: { column: 'item' },
				right: { table: 'pages', column: 'id' },
				cast: 'both',
			});
		});

		test('should cast the related key an o2a _some selects', () => {
			const { root } = planUuid('pages', {
				fields: ['id'],
				filter: { '$FOLLOW(articles, item, collection)': { _some: { title: { _eq: 'a' } } } },
			});

			const entry = root.statement.where[0] as Extract<ReadWhereEntry, { kind: 'relational' }>;

			expect(entry.key).toEqual({ kind: 'castKey', ref: { table: 'pages', column: 'id' } });

			expect(entry.statement.select).toEqual([
				{
					kind: 'expr',
					expr: { kind: 'castKey', ref: { table: entry.statement.source.alias, column: 'item' } },
					as: 'item',
				},
			]);
		});
	});

	test('should alias _some on a self o2m apart from the root', () => {
		const { root } = plan('categories', { fields: ['id'], filter: { children: { _some: { name: { _eq: 'a' } } } } });
		const entry = root.statement.where[0] as Extract<ReadWhereEntry, { kind: 'relational' }>;

		expect(entry.statement.source.alias).not.toBe('categories');
	});

	test('should read a filter through an o2m as _some, without repeating rows', () => {
		const { root } = plan('articles', { fields: ['title'], filter: { comments: { text: { _eq: 'a' } } } });

		expect(root.statement).toMatchObject({ joins: [], distinct: false, wrapper: null });
		expect(root.statement.where).toEqual([expect.objectContaining({ kind: 'relational' })]);
	});

	test('should keep the first row per item for a sort that repeats rows', () => {
		const { root } = plan('articles', { fields: ['title'], sort: ['comments.text'] });
		const sortAlias = root.statement.order.at(-1)!.as!;

		expect(root.statement.select.map((select) => select.kind)).toEqual(['expr', 'expr', 'rowNumber']);

		expect(root.statement.order[0]).toEqual({
			expr: { kind: 'name', name: 'directus_row_number' },
			order: 'asc',
			as: null,
		});

		expect(root.statement.wrapper).toMatchObject({
			order: [{ expr: { kind: 'name', name: `inner.${sortAlias}` }, order: 'asc' }],
		});
	});

	test('should not wrap a statement whose joins are all to-one', () => {
		const { root } = plan('articles', {
			fields: ['title'],
			sort: ['author.name'],
			filter: { author: { name: { _eq: 'a' } } },
		});

		expect(root.statement).toMatchObject({ distinct: false, wrapper: null });
	});

	test('should join the filter with the node cases', () => {
		const { root } = plan('articles', { fields: ['id'], filter: { title: { _eq: 'a' } } }, [
			{ collection: 'articles', permissions: itemRule },
		]);

		expect(root.statement.where).toEqual([
			{
				kind: 'logical',
				operator: '_and',
				filters: [
					[{ kind: 'conditional', expr: column('articles', 'title'), operator: '_eq', value: 'a' }],
					[
						{
							kind: 'logical',
							operator: '_or',
							filters: [
								[{ kind: 'conditional', expr: column('articles', 'status'), operator: '_eq', value: 'published' }],
							],
						},
					],
				],
			},
		]);
	});

	test('should guard a filtered path by the cases of its own table inline and of a joined table by its keys', () => {
		const { root } = plan('articles', { fields: ['id'], filter: { author: { name: { _nnull: true } } } }, [
			{ collection: 'articles', fields: ['id'] },
			{ collection: 'articles', permissions: itemRule, fields: ['*'] },
			{ collection: 'users', fields: ['id'] },
			{ collection: 'users', permissions: { name: { _eq: 'a' } }, fields: ['*'] },
		]);

		const users = root.statement.joins[0]!.source.alias;
		const [{ filters }] = root.statement.where as [Extract<ReadWhereEntry, { kind: 'logical' }>];

		expect(filters[0]).toEqual([
			{
				kind: 'conditional',
				expr: {
					kind: 'when',
					expr: column(users, 'name'),
					where: [
						{
							kind: 'logical',
							operator: '_or',
							filters: [
								[{ kind: 'conditional', expr: column('articles', 'status'), operator: '_eq', value: 'published' }],
							],
						},
						{
							kind: 'relational',
							key: { kind: 'ref', ref: { table: users, column: 'id' } },
							statement: expect.objectContaining({
								source: { collection: 'users', alias: expect.any(String) },
								where: [
									{
										kind: 'logical',
										operator: '_or',
										filters: [[expect.objectContaining({ operator: '_eq', value: 'a' })]],
									},
								],
							}),
						},
					],
				},
				operator: '_nnull',
				value: true,
			},
		]);
	});

	test.each([
		{ name: 'a rule', permissions: { author: { name: { _eq: 'a' } } } },
		{ name: 'a stale rule', permissions: { author: { org: { _eq: 1 } } } },
	])('should drop the WHERE and joins of $name next to {}', ({ permissions }) => {
		const { root } = plan('articles', { fields: ['id'] }, [
			{ collection: 'articles', permissions, fields: ['id'] },
			{ collection: 'articles', permissions: {}, fields: ['id'] },
			{ collection: 'users' },
		]);

		expect(root.statement.joins).toEqual([]);
		expect(root.statement.where).toEqual([]);
	});

	test('should select each field and relation under its rules', () => {
		const { root } = plan('articles', { fields: ['title', 'comments.text', 'author.name'] }, [
			{ collection: 'articles', permissions: itemRule, fields: ['title', 'comments', 'author'] },
			{ collection: 'articles', permissions: {}, fields: ['id'] },
			{ collection: 'comments' },
			{ collection: 'users' },
		]);

		const when = {
			kind: 'when',
			where: [{ kind: 'logical', operator: '_or', filters: [[expect.objectContaining({ operator: '_eq' })]] }],
		};

		expect(root.statement.select).toEqual([
			{ kind: 'expr', expr: { ...when, expr: column('articles', 'title') }, as: 'title' },
			{ kind: 'expr', expr: column('articles', 'author'), as: 'author' },
			{ kind: 'expr', expr: column('articles', 'id'), as: 'id' },
			{ kind: 'expr', expr: { ...when, expr: { kind: 'one' } }, as: 'comments' },
			{ kind: 'expr', expr: { ...when, expr: { kind: 'one' } }, as: 'directus_flag_author' },
		]);
	});

	test('should plan a selected count as a sub-statement under its rules', () => {
		const { root } = plan('articles', { fields: ['count(comments)'] }, [
			{ collection: 'articles' },
			{ collection: 'comments', permissions: { text: { _neq: 'x' } } },
		]);

		const { expr } = root.statement.select[0] as Extract<ReadSelect, { kind: 'expr' }>;
		const { statement } = expr as Extract<ReadExpr, { kind: 'count' }>;

		const alias = generateRelationalQueryAlias('articles', 'comments', 'articles', { _or: [{ text: { _neq: 'x' } }] });

		expect(statement.source).toEqual({ collection: 'comments', alias });

		expect(statement.where[0]).toEqual({
			kind: 'link',
			left: { table: alias, column: 'article' },
			right: { table: 'articles', column: 'id' },
		});
	});

	test('should search the searchable fields without cases for admins', () => {
		const { root } = plan('users', { fields: ['id'], search: '1' });
		const search = root.statement.where.at(-1) as Extract<ReadWhereEntry, { kind: 'search' }>;

		expect(search.query).toBe('1');

		expect(search.fields.map(({ expr, when }) => [(expr as { field: FieldOverview }).field.field, when])).toEqual([
			['id', null],
			['name', null],
		]);
	});

	test('should restrict a searched field by its rules', () => {
		const { root } = plan('articles', { fields: ['title'], search: 'a' }, [
			{ collection: 'articles', fields: ['title'], permissions: itemRule },
			{ collection: 'articles', fields: ['id'], permissions: {} },
		]);

		const search = root.statement.where.at(-1) as Extract<ReadWhereEntry, { kind: 'search' }>;

		expect(search.fields).toEqual([
			{
				expr: column('articles', 'title'),
				when: [
					{
						kind: 'logical',
						operator: '_or',
						filters: [
							[{ kind: 'conditional', expr: column('articles', 'status'), operator: '_eq', value: 'published' }],
						],
					},
				],
			},
		]);
	});

	test('should join a relation only the search rules reach', () => {
		const { root } = plan('articles', { fields: ['id'], search: 'a' }, [
			{ collection: 'articles', fields: ['id'] },
			{ collection: 'articles', fields: ['title'], permissions: { author: { name: { _eq: 'a' } } } },
		]);

		expect(root.statement.joins.map((join) => join.source.collection)).toEqual(['users']);
	});

	test('should select aggregates before the group columns', () => {
		const { root } = plan('articles', { group: ['status'], aggregate: { count: ['*'], sum: ['rating'] } });

		expect(root.statement).toMatchObject({
			aggregate: true,
			group: { by: [column('articles', 'status')], sortFields: null },
		});

		expect(root.statement.select).toEqual([
			{ kind: 'aggregate', method: 'count', column: '*', as: 'count' },
			{ kind: 'aggregate', method: 'sum', column: { table: 'articles', column: 'rating' }, as: 'sum->rating' },
			{ kind: 'expr', expr: column('articles', 'status'), as: 'status' },
		]);
	});

	test('should count items once for a filter through an o2m', () => {
		const { root } = plan('articles', { aggregate: { count: ['*'] }, filter: { comments: { text: { _eq: 'a' } } } });

		expect(root.statement.select[0]).toEqual({ kind: 'aggregate', method: 'count', column: '*', as: 'count' });
	});

	test('should aggregate a function under the field as written', () => {
		const { root } = plan('articles', { aggregate: { max: ['year(published_on)', 'published_on'] } });

		expect(root.statement.select).toEqual([
			{
				kind: 'aggregate',
				method: 'max',
				column: {
					kind: 'column',
					table: 'articles',
					collection: 'articles',
					field: schema.collections['articles']!.fields['published_on'],
					fn: { kind: 'column', name: 'year' },
				},
				as: 'max->year(published_on)',
			},
			{
				kind: 'aggregate',
				method: 'max',
				column: { table: 'articles', column: 'published_on' },
				as: 'max->published_on',
			},
		]);
	});

	test('should order by an aggregate name', () => {
		const { root } = plan('articles', { group: ['status'], aggregate: { sum: ['rating'] }, sort: ['-sum.rating'] });

		expect(root.statement.order).toEqual([{ expr: { kind: 'name', name: 'sum->rating' }, order: 'desc', as: null }]);
	});

	test('should group by position or case/when when columns have rules', () => {
		const { root } = plan('articles', { group: ['status'], aggregate: { count: ['*'] } }, [
			{ collection: 'articles', permissions: itemRule, fields: ['status'] },
			{ collection: 'articles', permissions: {}, fields: ['id'] },
		]);

		expect(root.statement.group!.by[0]).toMatchObject({ kind: 'position', position: 2, expr: { kind: 'when' } });
	});

	test('should plan a step per child, one per collection for a2o', () => {
		const { root } = plan('articles', {
			fields: ['author.name', 'comments.text', 'item:pages.title', 'item:headings.title'],
		});

		expect(root.nested.map((step) => [step.child!.fieldKey, step.node.collection])).toEqual([
			['author', 'users'],
			['comments', 'comments'],
			['item', 'pages'],
			['item', 'headings'],
		]);
	});

	test.each([
		['another field', { text: { _eq: 'a' } }, '_eq'],
		['the link column', { article: { _in: [5, 6, 7] } }, '_in'],
		['the link column with another operator', { article: { _eq: 5 } }, '_eq'],
	])('should AND the parent keys with a filter on %s', (_name, filter, operator) => {
		const { root } = plan('articles', { fields: ['comments.text'], deep: { comments: { _filter: filter } } });

		expect(root.nested[0]!.statement.where).toEqual([
			expect.objectContaining({ kind: 'conditional', operator }),
			{ kind: 'keys', slot: 0, expr: column('comments', 'article') },
		]);
	});

	test('should select a flag per column for an item access check, and no nested steps', () => {
		const node = buildFlagsNode(
			{ collection: 'articles', fields: ['title', 'author'], keys: null, limit: 1 },
			{ schema, rules: null },
		);

		const { root } = planRead(node, { flagsOnly: true });

		expect(root.nested).toEqual([]);

		expect(root.statement.select).toEqual([
			{ kind: 'expr', expr: { kind: 'one' }, as: 'title' },
			{ kind: 'expr', expr: { kind: 'one' }, as: 'author' },
			{ kind: 'expr', expr: { kind: 'one' }, as: 'id' },
		]);
	});

	test('should count distinct keys only with a join, unordered and unpaginated', () => {
		const count = (filter: Filter | null) =>
			planRead(buildCountNode({ collection: 'articles', filter, search: null }, { schema, rules: null }), {
				count: true,
			}).root.statement;

		expect(count(null)).toMatchObject({
			select: [{ kind: 'aggregate', method: 'count', column: '*', as: 'count' }],
			order: [],
			pagination: null,
		});

		expect(count({ author: { name: { _eq: 'a' } } }).select).toEqual([
			{ kind: 'aggregate', method: 'countDistinct', column: [{ table: 'articles', column: 'id' }], as: 'count' },
		]);
	});

	test.each([
		['a limit, an offset and a page', { _limit: 2, _offset: 1, _page: 2 }, { skip: 3, limit: 2 }],
		['the default limit', {}, { skip: 0, limit: Number(useEnv()['QUERY_LIMIT_DEFAULT']) }],
	])("should cut each parent's o2m rows in SQL with %s", (_name, deep, cut) => {
		const { root } = plan('articles', { fields: ['comments.text'], deep: { comments: deep } });

		expect(root.nested[0]!.statement.perParent).toEqual({
			partition: { table: 'comments', column: 'article' },
			keyColumn: { table: 'comments', column: 'id' },
			...cut,
		});
	});

	test.each([
		['no limit', { _limit: -1 }],
		['a group', { _group: ['text'] }],
	])('should leave the o2m slice to the merge with %s', (_name, deep) => {
		const { root } = plan('articles', { fields: ['comments.text'], deep: { comments: deep } });

		expect(root.nested[0]!.statement.perParent).toBeNull();
	});

	test('should not cut the root or a nested m2o', () => {
		const { root } = plan('articles', { fields: ['author.name'] });

		expect([root.statement.perParent, root.nested[0]!.statement.perParent]).toEqual([null, null]);
	});
});
