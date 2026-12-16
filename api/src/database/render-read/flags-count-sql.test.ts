import type { Filter, Permission } from '@directus/types';
import knex, { type Knex } from 'knex';
import { describe, expect, test } from 'vitest';
import { rulesFrom, schema } from '../../test-utils/build-ast.js';
import { buildCountNode } from '../build-ast/build-count-node.js';
import { buildFlagsNode } from '../build-ast/build-flags-node.js';
import { planRead } from '../plan-read/plan-read.js';
import { renderStatement } from './render-statement.js';

const clients = ['pg', 'cockroachdb', 'mysql2', 'sqlite3', 'mssql', 'oracledb'];

const itemRule = { status: { _eq: 'published' } };

type Compiled = { sql: string; bindings: readonly unknown[] } | { error: string };

/** A builder is a thenable that runs the query, so it's passed around wrapped */
type Built = { builder: Knex.QueryBuilder };

function compile(build: () => Built): Compiled {
	try {
		const { sql, bindings } = build().builder.toSQL();
		return { sql, bindings };
	} catch (error) {
		return { error: (error as Error).message };
	}
}

const flagCases: {
	name: string;
	collection: string;
	fields: string[];
	keys: number[];
	rows: Partial<Permission>[] | null;
}[] = [
	{ name: 'admin', collection: 'articles', fields: ['title', 'rating'], keys: [1, 2], rows: null },
	{ name: 'no fields', collection: 'articles', fields: [], keys: [1], rows: [{ collection: 'articles' }] },
	{
		name: 'field rules only',
		collection: 'articles',
		fields: ['title'],
		keys: [1, 2],
		rows: [{ collection: 'articles', fields: ['title', 'id'] }],
	},
	{
		name: 'item rules with when-cases',
		collection: 'articles',
		fields: ['title', 'id', 'comments'],
		keys: [1, 2, 3],
		rows: [
			{ collection: 'articles', permissions: itemRule, fields: ['title', 'comments'] },
			{ collection: 'articles', permissions: {}, fields: ['id', 'author'] },
		],
	},
	{ name: 'an o2m alias field', collection: 'articles', fields: ['comments'], keys: [1], rows: null },
	{ name: 'a geometry field', collection: 'places', fields: ['location', 'name'], keys: [1], rows: null },
	{
		name: 'a rule through a to-many relation',
		collection: 'articles',
		fields: ['title'],
		keys: [1, 2],
		rows: [
			{ collection: 'articles', permissions: { comments: { text: { _eq: 'a' } } }, fields: ['title'] },
			{ collection: 'articles', permissions: itemRule, fields: ['id'] },
			{ collection: 'comments' },
		],
	},
	{
		name: 'a rule through an m2o',
		collection: 'articles',
		fields: ['title', 'author'],
		keys: [1],
		rows: [{ collection: 'articles', permissions: { author: { name: { _eq: 'a' } } } }, { collection: 'users' }],
	},
	{ name: 'a singleton read', collection: 'articles', fields: ['title'], keys: [], rows: [{ collection: 'articles' }] },
	{ name: 'an unknown field', collection: 'articles', fields: ['nope', 'title'], keys: [1], rows: null },
	{
		name: 'a forbidden field',
		collection: 'articles',
		fields: ['title', 'body'],
		keys: [1],
		rows: [{ collection: 'articles', fields: ['id'] }],
	},
	{ name: 'no rules', collection: 'articles', fields: ['title'], keys: [1], rows: [{ collection: 'users' }] },
	{
		name: 'an inactive collection',
		collection: 'archive',
		fields: ['title'],
		keys: [1],
		rows: [{ collection: 'archive' }],
	},
	{
		name: 'every allowed field, as returnAllowedRootFields reads them',
		collection: 'articles',
		fields: ['title', 'status', 'id'],
		keys: [1, 2],
		rows: [
			{ collection: 'articles', permissions: itemRule, fields: ['title', 'status'] },
			{ collection: 'articles', permissions: { rating: { _gt: 1 } }, fields: ['id', 'status'] },
		],
	},
];

const countCases: { name: string; filter: Filter | null; search: string | null; rows: Partial<Permission>[] | null }[] =
	[
		{ name: 'no filter', filter: null, search: null, rows: null },
		{ name: 'a plain filter', filter: { title: { _eq: 'a' } }, search: null, rows: null },
		{ name: 'an m2o filter', filter: { author: { name: { _eq: 'a' } } }, search: null, rows: null },
		{ name: 'an o2m filter', filter: { comments: { text: { _eq: 'a' } } }, search: null, rows: null },
		{ name: 'a search', filter: null, search: 'a', rows: null },
		{ name: 'item rules', filter: null, search: null, rows: [{ collection: 'articles', permissions: itemRule }] },
		{
			name: 'a filter next to item rules',
			filter: { rating: { _gt: 1 } },
			search: null,
			rows: [{ collection: 'articles', permissions: itemRule }],
		},
		{
			name: 'a rule through an m2o',
			filter: null,
			search: null,
			rows: [{ collection: 'articles', permissions: { author: { name: { _eq: 'a' } } } }, { collection: 'users' }],
		},
		{
			name: 'a search with field rules',
			filter: null,
			search: 'a',
			rows: [
				{ collection: 'articles', fields: ['id', 'status'], permissions: itemRule },
				{ collection: 'articles', fields: ['id', 'title'], permissions: { rating: { _gt: 1 } } },
			],
		},
		{ name: 'a filter on a field that is a number', filter: { rating: { _eq: '3' } }, search: null, rows: null },
		{ name: 'an unknown filter field', filter: { nope: { _eq: 1 } }, search: null, rows: null },
	];

/** The statement `validateItemAccess` awaits */
function flags(db: Knex, { collection, fields, keys, rows }: (typeof flagCases)[number]): Built {
	const node = buildFlagsNode(
		{
			collection,
			fields,
			systemQuery: keys.length > 0 ? { filter: { id: { _in: keys } } } : null,
			limit: keys.length > 0 ? keys.length : 1,
		},
		{ schema, rules: rows && rulesFrom(rows) },
	);

	const { statement } = planRead(node, { flagsOnly: true }).root;

	return { builder: renderStatement(statement, { keys: [], pagination: null }, { knex: db, schema }) };
}

/** The statement `MetaService.filterCount` awaits, for a user whose access to the collection is already checked */
function count(db: Knex, { filter, search, rows }: (typeof countCases)[number]): Built {
	const node = buildCountNode({ collection: 'articles', filter, search }, { schema, rules: rows && rulesFrom(rows) });
	const { statement } = planRead(node, { count: true }).root;

	return { builder: renderStatement(statement, { keys: [], pagination: null }, { knex: db, schema }) };
}

describe.each(clients)('flags and count SQL on %s', (client) => {
	const db = knex({ client, useNullAsDefault: true });

	test.each(flagCases)("should render validateItemAccess's flags for $name", (flagCase) => {
		expect(compile(() => flags(db, flagCase))).toMatchSnapshot();
	});

	test.each(countCases)("should render filterCount's count for $name", (countCase) => {
		expect(compile(() => count(db, countCase))).toMatchSnapshot();
	});
});
