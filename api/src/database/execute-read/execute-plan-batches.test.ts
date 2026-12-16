import type { Item, Query } from '@directus/types';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { schema } from '../../test-utils/build-ast.js';
import { createReadDatabase } from '../../test-utils/read-database.js';
import { buildAst } from '../build-ast/build-ast.js';
import { planRead } from '../plan-read/plan-read.js';
import { type ExecuteContext, executePlan } from './execute-plan.js';

vi.mock('@directus/env', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@directus/env')>();
	return { ...actual, useEnv: () => ({ ...actual.useEnv(), RELATIONAL_BATCH_SIZE: 2 }) };
});

// More comments than fit in one o2m batch of 2
const seed: Record<string, Item[]> = {
	articles: [{ id: 1 }, { id: 2 }],
	comments: [
		{ id: 1, text: 'a', article: 1 },
		{ id: 2, text: 'b', article: 1 },
		{ id: 3, text: 'c', article: 1 },
		{ id: 4, text: 'd', article: 2 },
		{ id: 5, text: 'e', article: 2 },
	],
};

function plan(query: Query) {
	return planRead(buildAst({ collection: 'articles', query }, { schema, rules: null }));
}

describe('executePlan with several o2m batches', () => {
	let context: ExecuteContext;

	beforeAll(async () => {
		context = { knex: await createReadDatabase(seed), schema, accountability: null, stripNonRequested: true };
	});

	afterAll(async () => {
		await context.knex.destroy();
	});

	test('should read every batch', async () => {
		expect(await executePlan(plan({ fields: ['id', 'comments.text'] }), context)).toEqual([
			{ id: 1, comments: [{ text: 'a' }, { text: 'b' }, { text: 'c' }] },
			{ id: 2, comments: [{ text: 'd' }, { text: 'e' }] },
		]);
	});

	test('should skip the offset once per parent, whatever the batches', async () => {
		const query = { fields: ['id', 'comments.text'], deep: { comments: { _offset: 1 } } };

		expect(await executePlan(plan(query), context)).toEqual([
			{ id: 1, comments: [{ text: 'b' }, { text: 'c' }] },
			{ id: 2, comments: [{ text: 'e' }] },
		]);
	});

	test('should cut each parent to its page', async () => {
		const query = { fields: ['id', 'comments.text'], deep: { comments: { _limit: 1, _page: 2, _sort: ['-text'] } } };

		expect(await executePlan(plan(query), context)).toEqual([
			{ id: 1, comments: [{ text: 'b' }] },
			{ id: 2, comments: [{ text: 'd' }] },
		]);
	});
});
