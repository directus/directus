import { SchemaBuilder } from '@directus/schema-builder';
import type { Filter, Permission, Query } from '@directus/types';
import type { Rules } from '../permissions/modules/fetch-rules/fetch-rules.js';

/** Schema shared by the read path tests: build, plan, render and execute */
export const schema = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('status').string();
		c.field('rating').integer();
		c.field('published_on').date();
		c.field('body').text();
		c.field('data').json();
		c.field('uid').uuid();
		c.field('author').m2o('users');
		c.field('comments').o2m('comments', 'article');
		c.field('tags').m2m('tags');
		c.field('item').a2o(['pages', 'headings', 'archive']);
	})
	.collection('users', (c) => {
		c.field('id').id();
		c.field('name').string();

		c.field('password')
			.string()
			.options({ special: ['conceal'] });
	})
	.collection('comments', (c) => {
		c.field('id').id();
		c.field('text').string();
		c.field('data').json();
	})
	.collection('tags', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.collection('pages', (c) => {
		c.field('id').id();
		c.field('title').string();
	})
	.collection('headings', (c) => {
		c.field('id').id();
		c.field('title').string();
	})
	.collection('archive', (c) => {
		c.field('id').id();
		c.field('title').string();
	})
	.options({ status: 'archived' })
	.collection('sorted', (c) => {
		c.field('id').id();
		c.field('name').string();
		c.field('sort').integer().sort();
	})
	.collection('underscored', (c) => {
		c.field('_id').id();
		c.field('name').string();
	})
	.collection('places', (c) => {
		c.field('id').id();
		c.field('name').string();
		c.field('location').string();
	})
	.collection('categories', (c) => {
		c.field('id').id();
		c.field('name').string();
		c.field('children').o2m('categories', 'parent');
	})
	.build();

// The schema builder has no geometry type
schema.collections['places']!.fields['location']!.type = 'geometry.Point';

/** Builds read rules from permission rows, filling in defaults and grouping by collection in order */
export function rulesFrom(rows: Partial<Permission>[]): Rules<'read'> {
	const read = new Map<string, Permission[]>();

	rows.forEach((row, index) => {
		const permission: Permission = {
			id: index + 1,
			policy: 'p1',
			collection: '',
			action: 'read',
			permissions: {},
			validation: null,
			presets: null,
			fields: ['*'],
			...row,
		};

		const collectionRules = read.get(permission.collection);

		if (collectionRules) {
			collectionRules.push(permission);
		} else {
			read.set(permission.collection, [permission]);
		}
	});

	return { read };
}

/** Item rules everywhere, and fewer fields on the related collections */
const nestedFieldRules: Partial<Permission>[] = [
	{ collection: 'articles', permissions: { status: { _eq: 'published' } } },
	{ collection: 'users', permissions: { name: { _nnull: true } }, fields: ['id', 'name'] },
	{ collection: 'comments', permissions: { text: { _nnull: true } }, fields: ['id', 'text', 'article'] },
	{ collection: 'tags', fields: ['name'] },
	{ collection: 'pages', permissions: { title: { _nnull: true } }, fields: ['title'] },
	{ collection: 'headings', fields: ['id'] },
	{ collection: 'articles_tags_junction', permissions: { tags_id: { _nnull: true } } },
];

// Per collection: the primary key everywhere, every other field only where the item rule matches
const fieldSplits: Partial<Permission>[] = Object.entries({
	articles: { status: { _eq: 'published' } },
	users: { name: { _nnull: true } },
	comments: { text: { _nnull: true } },
	pages: { title: { _nnull: true } },
	headings: {},
	tags: {},
	articles_tags_junction: {},
}).flatMap(([collection, permissions]) => [
	{ collection, policy: 'p1', fields: ['id'] },
	{ collection, policy: 'p2', permissions, fields: ['*'] },
]);

const fieldPaths = [
	'title',
	'author.name',
	'comments.text',
	'comments.id,comments.article.title',
	'item.*',
	'tags.tags_id.name',
	'count(comments)',
];

const filterPaths: [string, Filter][] = [
	['title', { title: { _nnull: true } }],
	['author.name', { author: { name: { _nnull: true } } }],
	['count(comments)', { 'count(comments)': { _gt: 1 } }],
];

const rulePaths: [string, Filter][] = [
	['author.name', { author: { name: { _eq: 'ada' } } }],
	['comments _some', { comments: { _some: { text: { _eq: 'a' } } } }],
	['count(comments)', { 'count(comments)': { _gt: 2 } }],
];

/** A to-many relation of each kind, with a subfilter for `_some` and `_none` */
const toManyFilters: [string, string, string, Filter][] = [
	['o2m', 'articles', 'comments', { text: { _eq: 'a' } }],
	['m2m', 'articles', 'tags', { tags_id: { name: { _eq: 'red' } } }],
	['o2a', 'pages', '$FOLLOW(articles, item, collection)', { status: { _eq: 'published' } }],
];

/** Queries the read path snapshot tests run; `rows: null` means admin */
export const corpus: { name: string; collection: string; query: Query; rows: Partial<Permission>[] | null }[] = [
	{ name: 'default fields', collection: 'articles', query: {}, rows: null },
	{
		name: 'default fields, field rules',
		collection: 'articles',
		query: {},
		rows: [{ collection: 'articles', fields: ['id', 'title'] }],
	},
	{
		name: 'alias and json',
		collection: 'articles',
		query: { fields: ['t', 'json(data, a.b)'], alias: { t: 'title' } },
		rows: null,
	},
	{
		name: 'group overrides fields',
		collection: 'articles',
		query: { fields: ['title'], group: ['status'], aggregate: { count: ['*'] } },
		rows: null,
	},
	{ name: 'manual sort field', collection: 'sorted', query: {}, rows: [{ collection: 'sorted', fields: ['id'] }] },
	...withAndWithoutRules([
		{ name: '*.*', collection: 'articles', query: { fields: ['*.*'] } },
		{ name: '*.* without backlink', collection: 'comments', query: { fields: ['*.*.*'], backlink: false } },
		{ name: '*.* with backlink', collection: 'comments', query: { fields: ['*.*.*'], backlink: true } },
		{ name: 'm2o next to its key', collection: 'articles', query: { fields: ['author', 'author.name'] } },
		{
			name: 'o2m deep',
			collection: 'articles',
			query: { fields: ['comments.text'], deep: { comments: { _limit: 2, _sort: ['-id'], _group: ['text'] } } },
		},
		{
			name: 'scoped a2o',
			collection: 'articles',
			query: { fields: ['item:pages.title'], deep: { 'item:pages': { _limit: 1 } } },
		},
		{ name: 'a2o', collection: 'articles', query: { fields: ['item.*'] } },
		{ name: 'm2m', collection: 'articles', query: { fields: ['tags.tags_id.name'] } },
		{
			name: 'count and nested json',
			collection: 'articles',
			query: { fields: ['count(comments)', 'comments.json(data, a)'] },
		},
		{
			name: 'nested alias',
			collection: 'articles',
			query: { fields: ['author.n'], deep: { author: { _alias: { n: 'name' } } } },
		},
		{ name: 'relational filter', collection: 'articles', query: { filter: { author: { name: { _eq: 'a' } } } } },
		{
			name: '_some and _none',
			collection: 'articles',
			query: {
				filter: { comments: { _some: { text: { _eq: 'a' } } }, tags: { _none: { tags_id: { name: { _eq: 'b' } } } } },
			},
		},
		{
			name: '$FOLLOW filter',
			collection: 'users',
			query: { filter: { '$FOLLOW(articles, author)': { title: { _eq: 'a' } } } },
		},
		{ name: 'relational sort', collection: 'articles', query: { sort: ['-author.name'] } },
		{
			name: 'group and aggregate',
			collection: 'articles',
			query: { group: ['status'], aggregate: { sum: ['rating'] } },
		},
		{
			name: 'deep query parts',
			collection: 'articles',
			query: {
				fields: ['comments.text'],
				deep: { comments: { _filter: { text: { _contains: 'a' } }, _sort: ['text'], _limit: 3 } },
			},
		},
		{ name: 'search', collection: 'articles', query: { search: 'a' } },
		{
			name: 'filter, search and sort',
			collection: 'articles',
			query: { filter: { status: { _eq: 'a' } }, search: '12', sort: ['-title'] },
		},
		{ name: '_or with {}', collection: 'articles', query: { filter: { _or: [{}, { title: { _eq: 'a' } }] } } },
	]),
	{
		name: 'search with item rules',
		collection: 'articles',
		query: { fields: ['id', 'title'], search: 'a' },
		rows: [
			{ collection: 'articles', permissions: { status: { _eq: 'published' } }, fields: ['id', 'title'] },
			{ collection: 'articles', permissions: { rating: { _gt: 3 } }, fields: ['id', 'body'] },
		],
	},
	{
		name: 'two policies with field splits',
		collection: 'articles',
		query: { fields: ['id', 'title', 'status', 'author.name'] },
		rows: [
			{ collection: 'articles', policy: 'p1', permissions: { status: { _eq: 'published' } }, fields: ['id', 'title'] },
			{ collection: 'articles', policy: 'p2', permissions: { rating: { _gt: 3 } }, fields: ['id', 'status', 'author'] },
			{ collection: 'users' },
		],
	},
	...fieldPaths.map((path) => ({
		name: `field split on ${path}`,
		collection: 'articles',
		query: { fields: ['id', ...path.split(',')] },
		rows: fieldSplits,
	})),
	...filterPaths.flatMap(([path, filter]) => [
		{
			name: `filter and sort on ${path}, item rules`,
			collection: 'articles',
			query: { fields: ['id', 'title'], filter, sort: [`-${path}`, 'id'] },
			rows: nestedFieldRules,
		},
		{
			name: `filter and sort on ${path}, no related rules`,
			collection: 'articles',
			query: { fields: ['id', 'title'], filter, sort: [`-${path}`, 'id'] },
			rows: [{ collection: 'articles' }],
		},
	]),
	...rulePaths.map(([path, permissions]) => ({
		name: `rule on ${path}`,
		collection: 'articles',
		query: { fields: ['id'] },
		rows: [
			{ collection: 'articles', permissions },
			{ collection: 'users', permissions: { name: { _nnull: true } } },
			{ collection: 'comments', permissions: { text: { _nnull: true } } },
		],
	})),
	...toManyFilters.flatMap(([type, collection, field, subFilter]) =>
		(['_some', '_none'] as const).flatMap((operator) => {
			const filter = { [field]: { [operator]: subFilter } };

			return [
				...withAndWithoutRules([{ name: `${operator} on ${type}`, collection, query: { filter } }]),
				{
					name: `rule with ${operator} on ${type}`,
					collection,
					query: {},
					rows: [{ collection, permissions: filter }],
				},
			];
		}),
	),
	{
		name: '{} next to an item rule',
		collection: 'articles',
		query: {},
		rows: [
			{ collection: 'articles', permissions: { status: { _eq: 'published' } } },
			{ collection: 'articles', permissions: {}, fields: ['id', 'title'] },
			{ collection: 'comments' },
			{ collection: 'articles_tags_junction' },
		],
	},
	{
		name: 'item rules on o2m, count and a2o',
		collection: 'articles',
		query: { fields: ['id', 'comments.text', 'count(comments)', 'item:pages.title'] },
		rows: [
			{ collection: 'articles' },
			{ collection: 'comments', permissions: { text: { _nnull: true } }, fields: ['id', 'text'] },
			{ collection: 'pages', permissions: { title: { _contains: 'a' } } },
		],
	},
	{
		name: '_some with item rules',
		collection: 'articles',
		query: { filter: { comments: { _some: { text: { _eq: 'a' } } } } },
		rows: [{ collection: 'articles' }, { collection: 'comments', permissions: { text: { _nnull: true } } }],
	},
	{
		name: 'rule pruned by requested keys',
		collection: 'articles',
		query: { fields: ['id', 'title'] },
		rows: [
			{ collection: 'articles', permissions: { status: { _eq: 'a' } }, fields: ['id', 'title'] },
			{ collection: 'articles', permissions: { rating: { _gt: 1 } }, fields: ['body'] },
		],
	},
	{
		name: 'child without rules is pruned',
		collection: 'articles',
		query: { fields: ['title', 'comments.text', 'author.name'] },
		rows: [{ collection: 'articles' }, { collection: 'users' }],
	},
];

/**
 * Each case runs as admin, as a non-admin with rules on every collection, and as a non-admin with item and field rules
 * on the related collections.
 */
function withAndWithoutRules(cases: Omit<(typeof corpus)[number], 'rows'>[]): typeof corpus {
	const everyCollection = Object.keys(schema.collections).map((collection) => ({ collection }));

	return cases.flatMap((entry) => [
		{ ...entry, rows: null },
		{ ...entry, name: `${entry.name}, non-admin`, rows: everyCollection },
		{ ...entry, name: `${entry.name}, nested field rules`, rows: nestedFieldRules },
	]);
}
