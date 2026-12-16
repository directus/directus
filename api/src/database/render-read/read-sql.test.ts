import type { Item, Permission, Query } from '@directus/types';
import knex, { type Knex } from 'knex';
import { describe, expect, test } from 'vitest';
import { corpus, rulesFrom, schema } from '../../test-utils/build-ast.js';
import { buildAst } from '../build-ast/build-ast.js';
import type { ResolvedNode } from '../build-ast/lib/build-node.js';
import { bindStep, mergeUserKeys } from '../execute-read/lib/bind-step.js';
import { linkParents } from '../execute-read/lib/link-parents.js';
import { getAccessFlag } from '../plan-read/lib/plan-statement.js';
import { planRead, type ReadPlan, type ReadStep } from '../plan-read/plan-read.js';
import { type ReadParams, renderStatement } from './render-statement.js';

const clients = ['pg', 'cockroachdb', 'mysql2', 'sqlite3', 'mssql', 'oracledb'];

const itemRule = { status: { _eq: 'published' } };

// `title` and `comments` only where the item rule matches
const fieldRules: Partial<Permission>[] = [
	{ collection: 'articles', permissions: itemRule, fields: ['title', 'comments'] },
	{ collection: 'articles', permissions: {}, fields: ['id', 'author'] },
	{ collection: 'comments' },
	{ collection: 'users' },
];

// `rows: null` means admin
const cases: { name: string; collection: string; query: Query; rows: Partial<Permission>[] | null }[] = [
	{ name: 'plain fields', collection: 'articles', query: { fields: ['title', 'rating'] }, rows: null },
	{
		name: 'alias and functions',
		collection: 'articles',
		query: { fields: ['t', 'year(published_on)', 'json(data, a.b)'], alias: { t: 'title' } },
		rows: null,
	},
	{ name: 'geometry', collection: 'places', query: { fields: ['location'] }, rows: null },
	{
		name: 'pagination',
		collection: 'articles',
		query: { fields: ['title'], limit: 5, offset: 2, page: 3 },
		rows: null,
	},
	{ name: 'no limit', collection: 'articles', query: { fields: ['title'], limit: -1, offset: 2 }, rows: null },
	{
		name: 'sort with offset',
		collection: 'articles',
		query: { sort: ['-title', 'year(published_on)'], offset: 2 },
		rows: null,
	},
	{
		name: 'sort on a json column alias',
		collection: 'articles',
		query: { fields: ['json(data, a.b)'], sort: ['data_a_b_json'] },
		rows: null,
	},
	{
		name: 'm2o filter and sort',
		collection: 'articles',
		query: { filter: { author: { name: { _eq: 'a' } } }, sort: ['-author.name'] },
		rows: null,
	},
	{
		name: 'paths sharing a hop',
		collection: 'articles',
		query: { filter: { _and: [{ author: { name: { _eq: 'a' } } }, { author: { id: { _gt: 1 } } }] } },
		rows: null,
	},
	{
		name: 'paths sharing a hop, reversed',
		collection: 'articles',
		query: { filter: { _and: [{ author: { id: { _gt: 1 } } }, { author: { name: { _eq: 'a' } } }] } },
		rows: null,
	},
	{
		name: 'a2o filter',
		collection: 'articles',
		query: { filter: { 'item:pages': { title: { _eq: 'a' } } } },
		rows: null,
	},
	{ name: 'a2o sort', collection: 'articles', query: { sort: ['item:pages.title'] }, rows: null },
	{
		name: 'self m2o filter',
		collection: 'categories',
		query: { filter: { parent: { name: { _eq: 'a' } } } },
		rows: null,
	},
	{
		name: 'relational leaf',
		collection: 'comments',
		query: { filter: { article: { author: { _eq: 1 } } }, sort: ['article.author'] },
		rows: null,
	},
	{
		name: 'operators',
		collection: 'articles',
		query: {
			filter: {
				_and: [
					{ rating: { _in: [1, 2] } },
					{ rating: { _between: [1, 5] } },
					{ title: { _empty: true } },
					{ title: { _icontains: 'a' } },
					{ status: { _nnull: true } },
					{ body: { _eq: null } },
					{ title: { _nempty: false } },
				],
			},
		},
		rows: null,
	},
	{
		name: 'dates',
		collection: 'articles',
		query: {
			filter: {
				published_on: { _gt: '2024-01-01' },
				'year(published_on)': { _eq: 2024 },
			},
		},
		rows: null,
	},
	{ name: 'json', collection: 'articles', query: { filter: { data: { _json: { 'a.b': { _eq: 1 } } } } }, rows: null },
	{
		name: 'geometry',
		collection: 'places',
		// The Filter type wants a string; the operator takes the GeoJSON object too
		query: { filter: { location: { _intersects: { type: 'Point', coordinates: [1, 2] } } } } as Query,
		rows: null,
	},
	{
		name: 'user _or with {}',
		collection: 'articles',
		query: { filter: { _or: [{}, { author: { name: { _eq: 'a' } } }] } },
		rows: null,
	},
	{
		name: '_or with an entry without operator',
		collection: 'articles',
		query: { filter: { _or: [{ title: {} }, { status: { _eq: 'a' } }] } },
		rows: null,
	},
	{
		name: '_some and _none',
		collection: 'articles',
		query: {
			filter: { comments: { _some: { text: { _eq: 'a' } } }, tags: { _none: { tags_id: { name: { _eq: 'b' } } } } },
		},
		rows: null,
	},
	{
		name: '_some inside _or with {}',
		collection: 'articles',
		query: { filter: { _or: [{}, { comments: { _some: { text: { _eq: 'a' } } } }] } },
		rows: null,
	},
	{
		name: 'self _some',
		collection: 'categories',
		query: { filter: { children: { _some: { parent: { name: { _eq: 'a' } } } } } },
		rows: null,
	},
	{
		name: '_some with rules',
		collection: 'articles',
		query: { filter: { comments: { _some: { text: { _eq: 'a' } } } } },
		rows: [
			{ collection: 'articles', permissions: { status: { _eq: 'published' } } },
			{ collection: 'comments', permissions: { text: { _neq: 'x' } } },
		],
	},
	{
		name: 'o2m filters',
		collection: 'articles',
		query: { filter: { comments: { text: { _eq: 'a' } }, tags: { tags_id: { name: { _eq: 'b' } } } } },
		rows: null,
	},
	{ name: 'o2m alias leaf', collection: 'articles', query: { filter: { comments: { _null: true } } }, rows: null },
	{
		name: '$FOLLOW filters',
		collection: 'articles',
		query: { filter: { '$FOLLOW(comments, article)': { text: { _eq: 'a' } } } },
		rows: null,
	},
	{
		name: 'o2a $FOLLOW filter',
		collection: 'pages',
		query: { filter: { '$FOLLOW(articles, item, collection)': { title: { _eq: 'a' } } } },
		rows: null,
	},
	{
		name: 'o2m sort with pagination',
		collection: 'articles',
		query: { fields: ['title'], sort: ['comments.text', '-title'], limit: 3, offset: 1, page: 2 },
		rows: null,
	},
	{ name: 'o2m alias sort', collection: 'articles', query: { sort: ['-comments'] }, rows: null },
	{
		name: 'o2m sort and filter sharing a join',
		collection: 'articles',
		query: { sort: ['-comments.text'], filter: { comments: { text: { _eq: 'a' } } } },
		rows: null,
	},
	{
		name: 'm2o sort with an o2m filter',
		collection: 'articles',
		query: { sort: ['author.name', 'year(published_on)'], filter: { comments: { text: { _eq: 'a' } } } },
		rows: null,
	},
	{
		name: 'json sort with an o2m filter',
		collection: 'articles',
		query: {
			fields: ['json(data, a.b)'],
			sort: ['data_a_b_json'],
			filter: { comments: { text: { _eq: 'a' } } },
			limit: -1,
		},
		rows: null,
	},
	{
		name: '_some next to a filter on the same relation',
		collection: 'articles',
		query: {
			filter: { _and: [{ comments: { _some: { text: { _eq: 'a' } } } }, { comments: { text: { _eq: 'b' } } }] },
		},
		rows: null,
	},
	{
		name: '_some next to a sort on the same relation',
		collection: 'articles',
		query: { filter: { comments: { _some: { text: { _eq: 'a' } } } }, sort: ['comments.text'] },
		rows: null,
	},
	{
		name: 'item rules',
		collection: 'articles',
		query: { fields: ['title'] },
		rows: [{ collection: 'articles', permissions: itemRule }],
	},
	{
		name: 'item rules and a user filter',
		collection: 'articles',
		query: { fields: ['title'], filter: { title: { _eq: 'a' } } },
		rows: [{ collection: 'articles', permissions: itemRule }],
	},
	{
		name: 'fields split between two rules',
		collection: 'articles',
		query: { fields: ['title', 'rating', 'year(published_on)'] },
		rows: [
			{ collection: 'articles', permissions: itemRule, fields: ['id', 'title', 'published_on'] },
			{ collection: 'articles', permissions: { rating: { _gt: 1 } }, fields: ['id', 'rating'] },
		],
	},
	{
		name: '{} next to a relational item rule',
		collection: 'articles',
		query: { fields: ['id', 'title'] },
		rows: [
			{ collection: 'articles', permissions: { author: { name: { _eq: 'a' } } }, fields: ['id', 'title'] },
			{ collection: 'articles', permissions: {}, fields: ['id'] },
			{ collection: 'users' },
		],
	},
	{
		name: '{} next to a relational item rule and a user filter',
		collection: 'articles',
		query: { fields: ['id', 'title'], filter: { id: { _gt: 1 } } },
		rows: [
			{ collection: 'articles', permissions: { author: { name: { _eq: 'a' } } }, fields: ['id', 'title'] },
			{ collection: 'articles', permissions: {}, fields: ['id'] },
			{ collection: 'users' },
		],
	},
	{
		name: 'a stale rule next to {}',
		collection: 'articles',
		query: { fields: ['id'] },
		rows: [
			{ collection: 'articles', permissions: { author: { org: { _eq: 1 } } } },
			{ collection: 'articles', permissions: {} },
		],
	},
	{
		name: 'an o2m child under field rules',
		collection: 'articles',
		query: { fields: ['id', 'title', 'comments.text'] },
		rows: fieldRules,
	},
	{
		name: 'an o2m filter under field rules, sorted',
		collection: 'articles',
		query: { fields: ['id', 'title', 'comments.text'], filter: { comments: { text: { _eq: 'a' } } }, sort: ['title'] },
		rows: fieldRules,
	},
	{
		name: 'an o2m filter under field rules, sorted on a relation',
		collection: 'articles',
		query: {
			fields: ['id', 'title', 'comments.text'],
			filter: { comments: { text: { _eq: 'a' } } },
			sort: ['author.name'],
		},
		rows: fieldRules,
	},
	{
		name: 'an o2m sort under field rules',
		collection: 'articles',
		query: { fields: ['id', 'title'], sort: ['-comments.text'] },
		rows: fieldRules,
	},
	{ name: 'a selected count', collection: 'articles', query: { fields: ['count(comments)'] }, rows: null },
	{
		name: 'a selected count, {} on the counted collection',
		collection: 'articles',
		query: { fields: ['count(comments)'] },
		rows: [{ collection: 'articles' }, { collection: 'comments' }],
	},
	{
		name: 'a selected count under rules',
		collection: 'articles',
		query: { fields: ['count(comments)'] },
		rows: [
			{ collection: 'articles' },
			{
				collection: 'comments',
				permissions: { _and: [{ text: { _neq: 'x' } }, { article: { title: { _eq: 'a' } } }] },
			},
		],
	},
	{
		name: 'a selected count under field rules',
		collection: 'articles',
		query: { fields: ['id', 'count(comments)'] },
		rows: [
			{ collection: 'articles', permissions: itemRule, fields: ['comments'] },
			{ collection: 'articles', permissions: {}, fields: ['id'] },
			{ collection: 'comments', permissions: { text: { _neq: 'x' } } },
		],
	},
	{
		name: 'a count in a filter and a sort',
		collection: 'articles',
		query: { fields: ['title'], filter: { 'count(comments)': { _gt: 1 } }, sort: ['-count(comments)'] },
		rows: null,
	},
	{
		name: 'a count in a relational filter',
		collection: 'comments',
		query: { fields: ['text'], filter: { article: { 'count(comments)': { _gt: 1 } } } },
		rows: null,
	},
	{ name: 'a self count', collection: 'categories', query: { fields: ['count(children)'] }, rows: null },
	{ name: 'search', collection: 'users', query: { fields: ['id'], search: 'a' }, rows: null },
	{
		name: 'search under item rules',
		collection: 'articles',
		query: { fields: ['id'], search: 'a' },
		rows: [{ collection: 'articles', permissions: itemRule }],
	},
	{
		name: 'search under field rules',
		collection: 'articles',
		query: { fields: ['id'], search: 'a' },
		rows: [
			{ collection: 'articles', fields: ['id', 'title'], permissions: itemRule },
			{ collection: 'articles', fields: ['id', 'body'], permissions: { rating: { _gt: 1 } } },
		],
	},
	{
		name: 'search with a {} rule',
		collection: 'articles',
		query: { fields: ['id'], search: 'a' },
		rows: [
			{ collection: 'articles', fields: ['id', 'title'], permissions: {} },
			{ collection: 'articles', fields: ['id', 'body'], permissions: itemRule },
		],
	},
	{ name: 'numeric search', collection: 'articles', query: { fields: ['id'], search: '5' }, rows: null },
	{
		name: 'uuid search',
		collection: 'articles',
		query: { fields: ['id'], search: '5d3b6f5e-2c1a-4b8e-9f0a-1c2d3e4f5a6b' },
		rows: null,
	},
	{
		name: 'search with an o2m filter and a sort',
		collection: 'articles',
		query: { fields: ['id'], search: 'a', filter: { comments: { text: { _eq: 'a' } } }, sort: ['-title'] },
		rows: null,
	},
	{
		name: 'search with no field to match',
		collection: 'places',
		query: { fields: ['id'], search: 'abc' },
		rows: [{ collection: 'places', fields: ['id', 'location'], permissions: { name: { _eq: 'a' } } }],
	},
	{ name: 'count', collection: 'articles', query: { aggregate: { count: ['*'] } }, rows: null },
	{ name: 'countAll', collection: 'articles', query: { aggregate: { countAll: ['*'] } }, rows: null },
	{ name: 'countAll as GraphQL asks', collection: 'articles', query: { aggregate: { countAll: [] } }, rows: null },
	{
		name: 'countDistinct of the key',
		collection: 'articles',
		query: { aggregate: { countDistinct: ['id'] } },
		rows: null,
	},
	{
		name: 'sum grouped',
		collection: 'articles',
		query: { group: ['status'], aggregate: { sum: ['rating'], avg: ['rating'] }, limit: 5, offset: 2 },
		rows: null,
	},
	{
		name: 'group on a function',
		collection: 'articles',
		query: { group: ['year(published_on)'], aggregate: { count: ['*'] } },
		rows: null,
	},
	{
		name: 'group under field rules, sorted on the group',
		collection: 'articles',
		query: { group: ['status', 'rating'], aggregate: { count: ['*'] }, sort: ['status'] },
		rows: [
			{ collection: 'articles', permissions: itemRule, fields: ['status'] },
			{ collection: 'articles', permissions: {}, fields: ['id', 'rating'] },
		],
	},
	{
		name: 'count with an o2m filter',
		collection: 'articles',
		query: { aggregate: { count: ['*', 'id'], countAll: ['*'] }, filter: { comments: { text: { _eq: 'a' } } } },
		rows: null,
	},
	{
		name: 'countDistinct of the key with a join',
		collection: 'articles',
		query: { aggregate: { countDistinct: ['id'] }, filter: { author: { name: { _eq: 'a' } } } },
		rows: null,
	},
	{
		name: 'sort on an aggregate',
		collection: 'articles',
		query: { group: ['status'], aggregate: { sum: ['rating'] }, sort: ['-sum.rating', 'status'] },
		rows: null,
	},
	{
		name: 'sort on count',
		collection: 'articles',
		query: { aggregate: { count: ['*'] }, sort: ['count'], offset: 1 },
		rows: null,
	},
	{ name: 'empty aggregate', collection: 'articles', query: { fields: ['title'], aggregate: {} }, rows: null },
	{
		name: 'aggregate with search',
		collection: 'articles',
		query: { group: ['status'], aggregate: { count: ['*'] }, search: 'a' },
		rows: [
			{ collection: 'articles', fields: ['id', 'status'], permissions: itemRule },
			{ collection: 'articles', fields: ['id', 'title'], permissions: { rating: { _gt: 1 } } },
		],
	},
	...corpus,
	...[{ article: { _in: [5, 6, 7] } }, { article: { _eq: 5 } }, { text: { _eq: 'a' } }].map((filter) => ({
		name: `parent keys next to ${JSON.stringify(filter)}`,
		collection: 'articles',
		query: { fields: ['id', 'comments.text'], deep: { comments: { _filter: filter } } },
		rows: null,
	})),
	{
		name: 'nested m2o with an offset',
		collection: 'articles',
		query: { fields: ['author.name'], deep: { author: { _offset: 1 } } },
		rows: null,
	},
	{
		name: 'a2o with a limit and a page',
		collection: 'articles',
		query: { fields: ['item:pages.title', 'item:headings.title'], deep: { 'item:pages': { _limit: 1, _page: 2 } } },
		rows: null,
	},
];

type Compiled = { sql: string; bindings: readonly unknown[] };

function compile(builder: Knex.QueryBuilder): Compiled {
	const { sql, bindings } = builder.toSQL();
	return { sql, bindings };
}

/**
 * Two parent rows with keys 1 and 2; an a2o key is a string, pointing at each related collection in turn. Every access
 * flag is on.
 */
function parentRows(node: ResolvedNode): Item[] {
	const { collection } = node;

	const a2o = schema.relations.filter(
		(relation) => relation.collection === collection && relation.meta?.one_allowed_collections,
	);

	return [1, 2].map((key, index) => {
		const row: Item = Object.fromEntries(
			Object.keys(schema.collections[collection]!.fields).map((field) => [field, key]),
		);

		for (const relation of a2o) {
			row[relation.field] = String(key);
			row[relation.meta!.one_collection_field!] = relation.meta!.one_allowed_collections![index];
		}

		for (const relation of node.relations) {
			if (relation.guardedBy.length > 0) row[getAccessFlag(relation)] = 1;
		}

		return row;
	});
}

/** The statements `executePlan` issues, each nested node fetched for its parent rows in one batch */
function statements(db: Knex, plan: ReadPlan): Compiled[] {
	const compiled: Compiled[] = [];

	const walk = (step: ReadStep, params: ReadParams) => {
		compiled.push(compile(renderStatement(step.statement, params, { knex: db, schema })));

		for (const nested of step.nested) {
			const keys = linkParents(step.node, nested, parentRows(step.node)).keys;
			walk(nested, bindStep(nested, mergeUserKeys(nested, keys), 0));
		}
	};

	walk(plan.root, { keys: [], pagination: null });

	return compiled;
}

describe.each(clients)('read SQL on %s', (client) => {
	const db = knex({ client, useNullAsDefault: true });

	test.each(cases)('should render the SQL for $name', ({ collection, query, rows }) => {
		let ast;

		try {
			ast = buildAst({ collection, query }, { schema, rules: rows ? rulesFrom(rows) : null });
		} catch {
			// read-rows.test.ts records the error
			return;
		}

		expect(statements(db, planRead(ast))).toMatchSnapshot();
	});
});
