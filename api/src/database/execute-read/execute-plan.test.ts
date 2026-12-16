import type { Item, Query } from '@directus/types';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { schema } from '../../test-utils/build-ast.js';
import { createReadDatabase } from '../../test-utils/read-database.js';
import { buildAst } from '../build-ast/build-ast.js';
import { planRead } from '../plan-read/plan-read.js';
import { type ExecuteContext, executePlan } from './execute-plan.js';

const seed: Record<string, Item[]> = {
	users: [{ id: 7, name: 'ada' }],
	articles: [
		{ id: 1, author: 7 },
		{ id: 2, author: 7 },
		{ id: 3, author: null },
	],
};

function plan(collection: string, query: Query) {
	return planRead(buildAst({ collection, query }, { schema, rules: null }));
}

describe('executePlan', () => {
	let context: ExecuteContext;

	beforeAll(async () => {
		context = { knex: await createReadDatabase(seed), schema, accountability: null, stripNonRequested: true };
	});

	afterAll(async () => {
		await context.knex.destroy();
	});

	test('should bind raw keys when two children share a foreign key', async () => {
		const rows = await executePlan(
			plan('articles', { fields: ['author.name', 'a2.name'], alias: { a2: 'author' } }),
			context,
		);

		expect(rows).toEqual([
			{ author: { name: 'ada' }, a2: { name: 'ada' } },
			{ author: { name: 'ada' }, a2: { name: 'ada' } },
			{ author: null, a2: null },
		]);
	});

	test('should keep the injected columns when stripNonRequested is false', async () => {
		const rows = await executePlan(plan('articles', { fields: ['author.name'] }), {
			...context,
			stripNonRequested: false,
		});

		expect(rows[0]).toEqual({ author: { name: 'ada', id: 7 }, id: 1 });
	});

	test('should not run a nested step without keys', async () => {
		// Without the users table, the m2o statement fails if it runs
		const knex = await createReadDatabase(seed);
		await knex.schema.dropTable('users');

		const query = { fields: ['id', 'author.name'], filter: { author: { _null: true } } };

		try {
			expect(await executePlan(plan('articles', query), { ...context, knex })).toEqual([{ id: 3, author: null }]);
		} finally {
			await knex.destroy();
		}
	});
});
