import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import type { Knex } from 'knex';
import { describe, expect, test, vi } from 'vitest';
import { forgetRequestMemo, requestMemoMiddleware, withRequestMemo } from './request-memo.js';

const knex = {} as Knex;
const transaction = { isTransaction: true } as unknown as Knex;

/** Runs `callback` the way a route handler would, inside the middleware's request scope */
function inRequest<T>(callback: () => Promise<T>) {
	const res = new EventEmitter() as unknown as Response;
	let result!: Promise<T>;

	requestMemoMiddleware({} as Request, res, () => {
		result = callback();
	});

	return { result, res };
}

describe('withRequestMemo', () => {
	test('Loads every time outside of a request', async () => {
		const load = vi.fn().mockResolvedValue({ organization: 1 });

		await withRequestMemo('key', knex, load);
		await withRequestMemo('key', knex, load);

		expect(load).toHaveBeenCalledTimes(2);
	});

	test('Loads once per key within a request', async () => {
		const load = vi.fn().mockResolvedValue({ organization: 1 });

		const { result } = inRequest(async () => {
			const first = await withRequestMemo('key', knex, load);
			const second = await withRequestMemo('key', knex, load);
			const other = await withRequestMemo('other-key', knex, load);
			return { first, second, other };
		});

		const { first, second } = await result;

		expect(load).toHaveBeenCalledTimes(2);
		expect(second).toEqual(first);
	});

	test('Shares one load between concurrent callers', async () => {
		const load = vi.fn().mockResolvedValue({ organization: 1 });

		const { result } = inRequest(() =>
			Promise.all([withRequestMemo('key', knex, load), withRequestMemo('key', knex, load)]),
		);

		await result;

		expect(load).toHaveBeenCalledOnce();
	});

	test('Gives every caller its own copy', async () => {
		const load = vi.fn().mockResolvedValue({ organization: 1 });

		const { result } = inRequest(async () => {
			const first = await withRequestMemo<{ organization: number }>('key', knex, load);
			first.organization = 2;
			return await withRequestMemo<{ organization: number }>('key', knex, load);
		});

		expect(await result).toEqual({ organization: 1 });
	});

	test('Loads again after a write in the request', async () => {
		const load = vi.fn().mockResolvedValue({ organization: 1 });

		const { result } = inRequest(async () => {
			await withRequestMemo('key', knex, load);
			forgetRequestMemo();
			await withRequestMemo('key', knex, load);
		});

		await result;

		expect(load).toHaveBeenCalledTimes(2);
	});

	test('Always loads inside a transaction', async () => {
		const load = vi.fn().mockResolvedValue({ organization: 1 });

		const { result } = inRequest(async () => {
			await withRequestMemo('key', transaction, load);
			await withRequestMemo('key', transaction, load);
			await withRequestMemo('key', knex, load);
		});

		await result;

		expect(load).toHaveBeenCalledTimes(3);
	});

	test('Loads again after a failed load', async () => {
		const load = vi.fn().mockRejectedValueOnce(new Error('Connection lost')).mockResolvedValue({ organization: 1 });

		const { result } = inRequest(async () => {
			await expect(withRequestMemo('key', knex, load)).rejects.toThrow('Connection lost');
			return await withRequestMemo('key', knex, load);
		});

		expect(await result).toEqual({ organization: 1 });
		expect(load).toHaveBeenCalledTimes(2);
	});

	test.each(['finish', 'close'])('Stops remembering once the response emits "%s"', async (event) => {
		const load = vi.fn().mockResolvedValue({ organization: 1 });
		let continueAfterResponse!: () => void;
		const responded = new Promise<void>((resolve) => (continueAfterResponse = resolve));

		const { result, res } = inRequest(async () => {
			await withRequestMemo('key', knex, load);
			await responded;
			await withRequestMemo('key', knex, load);
		});

		await new Promise((resolve) => setImmediate(resolve));
		res.emit(event);
		continueAfterResponse();
		await result;

		expect(load).toHaveBeenCalledTimes(2);
	});
});
