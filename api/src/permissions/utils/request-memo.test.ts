import { EventEmitter } from 'node:events';
import type { SchemaOverview } from '@directus/types';
import type { Request, Response } from 'express';
import knex, { type Knex } from 'knex';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { onDatabaseQuery, requestMemoMiddleware, withRequestMemo } from './request-memo.js';

let db: Knex;
const schema = { collections: {}, relations: [] } as SchemaOverview;

beforeAll(async () => {
	db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
	db.on('query', onDatabaseQuery);
	await db.schema.createTable('users', (table) => table.integer('organization'));
});

afterAll(async () => {
	await db.destroy();
});

beforeEach(async () => {
	await db('users').del();
	await db('users').insert({ organization: 1 });
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

/** Runs `callback` the way a route handler would, inside the middleware's request scope */
function inRequest<T>(callback: () => Promise<T>, req: Partial<Request> = {}, res = new EventEmitter()) {
	let result!: Promise<T>;

	requestMemoMiddleware({ method: 'GET', path: '/items/posts', ...req } as Request, res as unknown as Response, () => {
		result = callback();
	});

	return { result, res };
}

const loadOrganization = (connection: Knex = db) =>
	vi.fn(async () => (await connection('users').first('organization')) as { organization: number });

describe('requestMemoMiddleware', () => {
	test.each(['POST', 'PATCH', 'DELETE'])('Loads every time in a %s request', async (method) => {
		const load = loadOrganization();

		const { result } = inRequest(
			async () => {
				await withRequestMemo('key', { knex: db, schema }, load);
				await withRequestMemo('key', { knex: db, schema }, load);
			},
			{ method },
		);

		await result;

		expect(load).toHaveBeenCalledTimes(2);
	});

	test('Loads every time for a file download', async () => {
		const load = loadOrganization();

		const { result } = inRequest(
			async () => {
				await withRequestMemo('key', { knex: db, schema }, load);
				await withRequestMemo('key', { knex: db, schema }, load);
			},
			{ path: '/assets/some-file' },
		);

		await result;

		expect(load).toHaveBeenCalledTimes(2);
	});

	test('Loads every time when the response already ended', async () => {
		const load = loadOrganization();
		const closed = Object.assign(new EventEmitter(), { closed: true });

		const { result } = inRequest(
			async () => {
				await withRequestMemo('key', { knex: db, schema }, load);
				await withRequestMemo('key', { knex: db, schema }, load);
			},
			{},
			closed,
		);

		await result;

		expect(load).toHaveBeenCalledTimes(2);
	});
});

describe('withRequestMemo', () => {
	test('Loads every time outside of a request', async () => {
		const load = loadOrganization();

		await withRequestMemo('key', { knex: db, schema }, load);
		await withRequestMemo('key', { knex: db, schema }, load);

		expect(load).toHaveBeenCalledTimes(2);
	});

	test('Loads once per key within a read-only request', async () => {
		const load = loadOrganization();

		const { result } = inRequest(async () => {
			const first = await withRequestMemo('key', { knex: db, schema }, load);
			const second = await withRequestMemo('key', { knex: db, schema }, load);
			await withRequestMemo('other-key', { knex: db, schema }, load);
			return { first, second };
		});

		const { first, second } = await result;

		expect(load).toHaveBeenCalledTimes(2);
		expect(second).toEqual(first);
	});

	test('Keeps loads from different database connections and schemas apart', async () => {
		const otherDb = { isTransaction: false } as unknown as Knex;
		const otherSchema = { collections: {}, relations: [] } as SchemaOverview;
		const load = vi.fn().mockResolvedValueOnce('a').mockResolvedValueOnce('b').mockResolvedValueOnce('c');

		const { result } = inRequest(async () => [
			await withRequestMemo('key', { knex: db, schema }, load),
			await withRequestMemo('key', { knex: otherDb, schema }, load),
			await withRequestMemo('key', { knex: db, schema: otherSchema }, load),
		]);

		expect(await result).toEqual(['a', 'b', 'c']);
	});

	test('Always loads without a database connection or schema', async () => {
		const load = vi.fn().mockResolvedValue('value');

		const { result } = inRequest(async () => {
			await withRequestMemo('key', { schema }, load);
			await withRequestMemo('key', { schema }, load);
			await withRequestMemo('key', { knex: db }, load);
			await withRequestMemo('key', { knex: db }, load);
		});

		await result;

		expect(load).toHaveBeenCalledTimes(4);
	});

	test('Gives every caller its own copy, keeping binary values intact', async () => {
		const load = vi.fn().mockResolvedValue({ organization: 1, avatar: Buffer.from('abc'), format: () => 'x' });

		const { result } = inRequest(async () => {
			const first = await withRequestMemo<any>('key', { knex: db, schema }, load);
			first.organization = 2;
			const second = await withRequestMemo<any>('key', { knex: db, schema }, load);
			second.organization = 3;
			return await withRequestMemo<any>('key', { knex: db, schema }, load);
		});

		const value = await result;

		expect(load).toHaveBeenCalledOnce();
		expect(value.organization).toBe(1);
		expect(Buffer.isBuffer(value.avatar)).toBe(true);
		expect(value.format()).toBe('x');
	});

	test('Loads fresh data for the rest of the request after a write', async () => {
		const load = loadOrganization();

		const { result } = inRequest(async () => {
			const before = await withRequestMemo('key', { knex: db, schema }, load);
			await db('users').update({ organization: 2 });
			const after = await withRequestMemo('key', { knex: db, schema }, load);
			await withRequestMemo('key', { knex: db, schema }, load);
			return { before, after };
		});

		const { before, after } = await result;

		expect(before).toEqual({ organization: 1 });
		expect(after).toEqual({ organization: 2 });
		expect(load).toHaveBeenCalledTimes(3);
	});

	test('Loads fresh data after raw SQL, which may write', async () => {
		const load = loadOrganization();

		const { result } = inRequest(async () => {
			await withRequestMemo('key', { knex: db, schema }, load);
			await db.raw('update users set organization = 2');
			return await withRequestMemo('key', { knex: db, schema }, load);
		});

		expect(await result).toEqual({ organization: 2 });
	});

	test('Keeps remembering after reads', async () => {
		const load = loadOrganization();

		const { result } = inRequest(async () => {
			await withRequestMemo('key', { knex: db, schema }, load);
			await db('users').select('organization');
			await db('users').first('organization');
			await withRequestMemo('key', { knex: db, schema }, load);
		});

		await result;

		expect(load).toHaveBeenCalledOnce();
	});

	test('Does not remember a load that a write overlapped', async () => {
		const { result } = inRequest(async () => {
			await withRequestMemo('key', { knex: db, schema }, async () => {
				await db('users').update({ organization: 2 });
				return { organization: 1 };
			});

			return await withRequestMemo('key', { knex: db, schema }, loadOrganization());
		});

		expect(await result).toEqual({ organization: 2 });
	});

	test('Always loads inside a transaction', async () => {
		const load = vi.fn().mockResolvedValue('value');

		// Opened outside the request, so its BEGIN statement doesn't turn the memo off first
		const trx = await db.transaction();

		const { result } = inRequest(async () => {
			await withRequestMemo('key', { knex: trx, schema }, load);
			await withRequestMemo('key', { knex: trx, schema }, load);
		});

		await result;
		await trx.rollback();

		expect(load).toHaveBeenCalledTimes(2);
	});

	test('Loads fresh data after a select that writes', async () => {
		const load = vi.fn().mockResolvedValue('value');

		const { result } = inRequest(async () => {
			await withRequestMemo('key', { knex: db, schema }, load);
			onDatabaseQuery({ method: 'select', sql: 'with moved as (update "users" set "organization" = 2) select 1' });
			await withRequestMemo('key', { knex: db, schema }, load);
		});

		await result;

		expect(load).toHaveBeenCalledTimes(2);
	});

	test('Keeps remembering after a select on columns named like write keywords', async () => {
		const load = vi.fn().mockResolvedValue('value');

		const { result } = inRequest(async () => {
			await withRequestMemo('key', { knex: db, schema }, load);
			onDatabaseQuery({ method: 'select', sql: 'select "date_updated", "user_created" from "posts"' });
			await withRequestMemo('key', { knex: db, schema }, load);
		});

		await result;

		expect(load).toHaveBeenCalledOnce();
	});

	test('Loads again once a remembered value is older than a second, whatever the system clock does', async () => {
		const now = vi.spyOn(performance, 'now');
		const load = loadOrganization();

		const { result } = inRequest(async () => {
			now.mockReturnValue(5000);
			await withRequestMemo('key', { knex: db, schema }, load);

			now.mockReturnValue(6000);
			vi.setSystemTime(new Date('2000-01-01'));
			await withRequestMemo('key', { knex: db, schema }, load);

			now.mockReturnValue(6001);
			await withRequestMemo('key', { knex: db, schema }, load);
		});

		await result;

		expect(load).toHaveBeenCalledTimes(2);
	});

	test('Lets a load look up the same key without waiting on itself', async () => {
		const { result } = inRequest(() =>
			withRequestMemo('key', { knex: db, schema }, () =>
				withRequestMemo('key', { knex: db, schema }, loadOrganization()),
			),
		);

		expect(await result).toEqual({ organization: 1 });
	});

	test('Loads again after a failed load', async () => {
		const load = vi.fn().mockRejectedValueOnce(new Error('Connection lost')).mockResolvedValue('value');

		const { result } = inRequest(async () => {
			await expect(withRequestMemo('key', { knex: db, schema }, load)).rejects.toThrow('Connection lost');
			return await withRequestMemo('key', { knex: db, schema }, load);
		});

		expect(await result).toBe('value');
		expect(load).toHaveBeenCalledTimes(2);
	});

	test.each(['finish', 'close'])('Stops remembering once the response emits "%s"', async (event) => {
		const load = vi.fn().mockResolvedValue('value');
		let continueAfterResponse!: () => void;
		const responded = new Promise<void>((resolve) => (continueAfterResponse = resolve));

		const { result, res } = inRequest(async () => {
			await withRequestMemo('key', { knex: db, schema }, load);
			await responded;
			await withRequestMemo('key', { knex: db, schema }, load);
		});

		await new Promise((resolve) => setImmediate(resolve));
		res.emit(event);
		continueAfterResponse();
		await result;

		expect(load).toHaveBeenCalledTimes(2);
	});
});
