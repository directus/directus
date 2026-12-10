import { AsyncLocalStorage } from 'node:async_hooks';
import type { RequestHandler } from 'express';
import type { Knex } from 'knex';

interface RequestMemo {
	active: boolean;
	entries: Map<string, Promise<unknown>>;
}

const storage = new AsyncLocalStorage<RequestMemo>();

/**
 * Lets permission lookups within one request reuse the data they load (e.g. the fields behind
 * `$CURRENT_USER.organization`). Nothing outlives the response, so work that continues after it
 * (like action hooks and flows) loads fresh data.
 */
export const requestMemoMiddleware: RequestHandler = (_req, res, next) => {
	const memo: RequestMemo = { active: true, entries: new Map() };

	const end = () => {
		memo.active = false;
		memo.entries.clear();
	};

	res.once('finish', end);
	res.once('close', end);

	storage.run(memo, next);
};

/**
 * Drops everything remembered in the current request, so data changed by a write is loaded again.
 */
export function forgetRequestMemo(): void {
	storage.getStore()?.entries.clear();
}

/**
 * Returns what `load` returned earlier in this request for the same key, or calls it.
 * Loads inside a transaction always run, as their result could still be rolled back.
 * Every caller gets its own copy, so one caller changing it can't affect another.
 */
export async function withRequestMemo<T>(key: string, knex: Knex | undefined, load: () => Promise<T>): Promise<T> {
	const memo = storage.getStore();

	if (!memo?.active || knex?.isTransaction) {
		return await load();
	}

	let pending = memo.entries.get(key) as Promise<T> | undefined;

	if (!pending) {
		pending = load();
		memo.entries.set(key, pending);

		pending.catch(() => {
			if (memo.entries.get(key) === pending) memo.entries.delete(key);
		});
	}

	return structuredClone(await pending);
}
