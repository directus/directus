import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
import type { SchemaOverview } from '@directus/types';
import type { RequestHandler } from 'express';
import type { Knex } from 'knex';
import { cloneDeep } from 'lodash-es';

/**
 * How long a remembered value is reused. Bounds how long a change made outside this request
 * (another request, process or database client) can go unseen by a request that is still running.
 */
const MAX_AGE = 1000;

// Anything else (writes, raw SQL, transaction statements) may change data that was remembered
const READ_METHODS = new Set<string | undefined>(['select', 'first', 'pluck']);

// Knex reports a read for a select that writes in a `WITH` clause, so the SQL is checked as well
const WRITE_KEYWORDS =
	/\b(insert|update|delete|merge|upsert|replace|truncate|create|alter|drop|grant|revoke|call|exec|execute)\b/i;

interface Entry {
	value: unknown;
	loadedAt: number;
}

interface RequestMemo {
	/** Off once the response is sent or the request writes to the database */
	active: boolean;
	entries: WeakMap<Knex, WeakMap<SchemaOverview, Map<string, Entry>>>;
}

const storage = new AsyncLocalStorage<RequestMemo>();

// In a request that writes, a check made before the first write could hand its data to the write's own check
const READ_REQUEST_METHODS = new Set(['GET', 'HEAD']);

// Browsers may keep a file for a long time, so its checks shouldn't share data that was even briefly outdated
const ASSETS_PATH = /^\/assets(\/|$)/;

/**
 * Lets permission checks within one read-only request reuse the data they load (e.g. the fields
 * behind `$CURRENT_USER.organization`) instead of loading it again for every check.
 */
export const requestMemoMiddleware: RequestHandler = (req, res, next) => {
	// A response that already ended (e.g. the client left during an earlier middleware) never reports it again
	if (
		!READ_REQUEST_METHODS.has(req.method) ||
		ASSETS_PATH.test(req.path) ||
		res.closed ||
		res.destroyed ||
		res.writableEnded
	) {
		return next();
	}

	const memo: RequestMemo = { active: true, entries: new WeakMap() };

	const end = () => stop(memo);

	res.once('finish', end);
	res.once('close', end);

	storage.run(memo, next);
};

/**
 * Called for every database query. After the first write a request goes back to loading fresh data
 * for every check, since a commit isn't reported on every database client.
 */
export function onDatabaseQuery({ method, sql }: { method?: string | undefined; sql?: string | undefined }): void {
	const memo = storage.getStore();
	if (!memo?.active) return;

	if (READ_METHODS.has(method) && !WRITE_KEYWORDS.test(sql ?? '')) return;

	stop(memo);
}

/**
 * Returns what `load` returned for the same key earlier in this request, or calls it.
 * Loads always run inside a transaction, outside a request, and once the request has written.
 * `canStore` is asked after each load whether its result may be reused.
 */
export async function withRequestMemo<T>(
	key: string,
	context: { knex?: Knex | undefined; schema?: SchemaOverview | undefined },
	load: () => Promise<T>,
	canStore: () => boolean = () => true,
): Promise<T> {
	const memo = storage.getStore();
	const { knex, schema } = context;

	if (!memo?.active || !knex || !schema || knex.isTransaction) {
		return await load();
	}

	const remembered = memo.entries.get(knex)?.get(schema)?.get(key);

	if (remembered && performance.now() - remembered.loadedAt <= MAX_AGE) {
		// Every caller gets its own copy, so one caller changing it can't affect another
		return cloneDeep(remembered.value as T);
	}

	// Monotonic, so a system clock correction can't extend how long a value is reused
	const loadedAt = performance.now();

	// Only finished loads are remembered, so a lookup nested inside `load` can't wait on itself
	const value = await load();

	if (memo.active && canStore()) {
		let bySchema = memo.entries.get(knex);

		if (!bySchema) {
			bySchema = new WeakMap();
			memo.entries.set(knex, bySchema);
		}

		let entries = bySchema.get(schema);

		if (!entries) {
			entries = new Map();
			bySchema.set(schema, entries);
		}

		entries.set(key, { value: cloneDeep(value), loadedAt });
	}

	return value;
}

function stop(memo: RequestMemo) {
	memo.active = false;
	memo.entries = new WeakMap();
}
