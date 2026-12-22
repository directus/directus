import type { Item, Query } from '@directus/types';
import type { Knex } from 'knex';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { schema } from '../../test-utils/build-ast.js';
import { createReadDatabase } from '../../test-utils/read-database.js';
import { buildAst } from '../build-ast/build-ast.js';
import { CapabilitiesHelperSQLite } from '../helpers/capabilities/dialects/sqlite.js';
import { planRead } from '../plan-read/plan-read.js';
import { executePlan } from './execute-plan.js';

const articles = Array.from({ length: 12 }, (_, index) => ({
	id: index + 1,
	title: `article ${index + 1}`,
	author: (index % 4) + 1,
	item: String((index % 3) + 1),
	collection: index % 2 === 0 ? 'pages' : 'headings',
}));

const seed: Record<string, Item[]> = {
	users: [1, 2, 3, 4].map((id) => ({ id, name: `user ${id}` })),
	articles,
	comments: articles.flatMap(({ id }) =>
		[1, 2, 3].map((n) => ({ id: id * 10 + n, text: n === 2 ? null : `c${(id * 7 + n) % 5}`, article: id })),
	),
	pages: [1, 2, 3].map((id) => ({ id, title: `page ${id}` })),
	headings: [1, 2, 3].map((id) => ({ id, title: `heading ${id}` })),
};

const cases: { name: string; query: Query }[] = [
	{ name: 'an m2o', query: { fields: ['id', 'author.name'] } },
	{
		name: 'an o2m cut per parent',
		query: { fields: ['id', 'comments.text'], deep: { comments: { _limit: 2, _offset: 1, _sort: ['-text'] } } },
	},
	{ name: 'an o2m without a limit', query: { fields: ['id', 'comments.text'], deep: { comments: { _limit: -1 } } } },
	{ name: 'an a2o', query: { fields: ['id', 'item:pages.title', 'item:headings.title'] } },
	{
		name: "the keys next to the user's _in on the link column",
		query: { fields: ['id', 'comments.text'], deep: { comments: { _filter: { article: { _in: [1, 2, 3] } } } } },
	},
];

const read = (db: Knex, query: Query) =>
	executePlan(planRead(buildAst({ collection: 'articles', query }, { schema, rules: null })), {
		knex: db,
		schema,
		accountability: null,
		stripNonRequested: true,
	});

describe('executePlan over a binding cap', () => {
	let db: Knex;

	beforeAll(async () => {
		db = await createReadDatabase(seed);
	});

	afterAll(async () => {
		await db.destroy();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	test.each(cases)('should give the same rows in chunks for $name', async ({ query }) => {
		const whole = await read(db, query);

		vi.spyOn(CapabilitiesHelperSQLite.prototype, 'getMaxBindings').mockReturnValue(8);

		expect(await read(db, query)).toEqual(whole);
	});

	test.each(cases)('should give the same rows in chunks of a list-scoped cap for $name', async ({ query }) => {
		const whole = await read(db, query);

		vi.spyOn(CapabilitiesHelperSQLite.prototype, 'getMaxBindings').mockReturnValue(2);
		vi.spyOn(CapabilitiesHelperSQLite.prototype, 'getMaxBindingsScope').mockReturnValue('list');

		expect(await read(db, query)).toEqual(whole);
	});
});
