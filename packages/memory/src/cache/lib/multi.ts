import { processId } from '@directus/utils/node';
import { LRUCache } from 'lru-cache';
import { type BusRedis, createBus } from '../../bus/index.js';
import type { Lock } from '../../kv/types/lock.js';
import { deserialize, serialize } from '../../utils/index.js';
import type { Cache } from '../types/class.js';
import type { CacheConfigMulti } from '../types/config.js';
import { CacheLocal } from './local.js';
import { CacheRedis } from './redis.js';

export const CACHE_CHANNEL_KEY = 'multi-cache';

export type CacheMultiMessageClear = {
	type: 'clear';

	/** Process this message came from */
	origin: string;

	/**
	 * Key to clear from the local memory
	 * Will clear all keys when left undefined
	 */
	key?: string;
};

/** Past this many per-key versions, all are reset at once (which also fences every pending read) */
const MAX_KEY_VERSIONS = 10_000;

export class CacheMulti implements Cache {
	processId: string = processId();

	local: CacheLocal;
	redis: CacheRedis;
	bus: BusRedis;

	/**
	 * Local values are only trusted while this process is subscribed to clear messages. If the
	 * subscriber is down, another process could clear a key without this process hearing about it.
	 */
	private listening = false;

	/**
	 * Bumped on every full clear and connection change, so a Redis read that overlapped one doesn't
	 * put a stale value into local memory. `keyVersions` does the same for writes to a single key.
	 */
	private generation = 0;
	private keyVersions = new Map<string, number>();

	/** How long a local copy may be used, counted from when its Redis read started */
	private maxAge: number | undefined;

	/**
	 * `performance.now()` deadline per local copy, checked here rather than trusting the LRU timer.
	 * A copy without one counts as expired whenever `maxAge` is set.
	 */
	private deadlines: LRUCache<string, number>;

	constructor(config: Omit<CacheConfigMulti, 'type'>) {
		this.local = new CacheLocal(config.local);
		this.redis = new CacheRedis(config.redis);
		this.bus = createBus({ type: 'redis', redis: config.redis.redis, namespace: config.redis.namespace });
		// A `ttl` of 0 means no expiry for the local store
		this.maxAge = config.local.ttl || undefined;

		// A `maxKeys` of 0 means no limit for the local store, so deadlines then age out on the TTL instead
		this.deadlines =
			this.maxAge === undefined
				? new LRUCache({ max: config.local.maxKeys || MAX_KEY_VERSIONS })
				: new LRUCache({
						ttl: this.maxAge,
						ttlAutopurge: true,
						...(config.local.maxKeys ? { max: config.local.maxKeys } : {}),
					});

		// The only place `listening` turns on, once the subscriber has confirmed the channel on a live connection
		this.bus.onConnectionChange((connected) => this.onConnectionChange(connected));

		// Explicitly wrap the function in a lambda to preserve the `this` context.
		// A failed first attempt (e.g. with the offline queue disabled) is retried on "ready".
		this.bus
			.subscribe<CacheMultiMessageClear>(CACHE_CHANNEL_KEY, (payload) => this.onMessageClear(payload))
			.catch(() => {});
	}

	async get<T = unknown>(key: string): Promise<T | undefined> {
		if (this.listening) {
			// Taken together with the value, so a refill during the lookup can't lend the old value its deadline
			const fence = this.fence(key);
			const expiresAt = this.deadlines.get(key);
			const local = await this.local.get<T>(key);

			// A clear that arrived during the lookup means the copy may be outdated
			if (local !== undefined && this.isFresh(expiresAt) && this.isUnchanged(key, fence)) {
				return local;
			}
		}

		const fence = this.fence(key);
		const expiresAt = this.deadline();
		const value = await this.redis.get<T>(key);

		// Copies of Redis reads need an expiry, as they don't see the key expire in Redis
		if (value !== undefined && expiresAt !== null && this.canStore(key, fence, expiresAt)) {
			await this.storeLocal(key, value, expiresAt);
		}

		return value;
	}

	async set(key: string, input: unknown): Promise<void> {
		// Callers may change the object once this returns control, e.g. while Redis is being written
		const value = deserialize(serialize(input));

		// Stops reads that started before this write from storing the older value
		this.bumpKey(key);
		const fence = this.fence(key);
		const expiresAt = this.deadline();

		await this.redis.set(key, value);

		// Checked before bumping again, so a clear that arrived during the write is still noticed
		const storable = this.canStore(key, fence, expiresAt);

		// Stops reads that started during this write, which may have seen the older value, from storing it
		this.bumpKey(key);

		if (storable) {
			await this.storeLocal(key, value, expiresAt);
		} else {
			await this.local.delete(key);
		}

		await this.clearOthers(key);
	}

	async delete(key: string): Promise<void> {
		this.bumpKey(key);
		await Promise.all([this.local.delete(key), this.redis.delete(key)]);

		// A read that ran while Redis was being updated may have copied the old value back
		this.bumpKey(key);
		await this.local.delete(key);

		await this.clearOthers(key);
	}

	async has(key: string): Promise<boolean> {
		// TODO: should this check local first?
		return await this.redis.has(key);
	}

	private async clearOthers(key?: string) {
		await this.bus.publish(CACHE_CHANNEL_KEY, {
			type: 'clear',
			key: key,
			origin: this.processId,
		});
	}

	async clear(): Promise<void> {
		this.bumpAll();
		await Promise.all([this.local.clear(), this.redis.clear()]);

		// A read that ran while Redis was being cleared may have copied an old value back
		this.bumpAll();
		await this.local.clear();

		await this.clearOthers();
	}

	async acquireLock(key: string): Promise<Lock> {
		return await this.redis.acquireLock(key);
	}

	async usingLock<T>(key: string, callback: () => Promise<T>): Promise<T> {
		return await this.redis.usingLock(key, callback);
	}

	private async onMessageClear(payload: CacheMultiMessageClear) {
		// Ignore messages that were sent by the current process. The message is sent in the set and
		// delete methods; we don't need to delete keys that are already up-to-date / already deleted
		if (payload.origin === this.processId) return;

		if (payload.key !== undefined) {
			this.bumpKey(payload.key);
			await this.local.delete(payload.key);
		} else {
			this.bumpAll();
			await this.local.clear();
		}
	}

	private async onConnectionChange(connected: boolean) {
		// Update the flag before awaiting, so a quick close/ready pair can't finish out of order
		this.bumpAll();
		this.listening = connected;
		await this.local.clear();
	}

	private fence(key: string) {
		return { generation: this.generation, keyVersion: this.keyVersions.get(key) ?? 0 };
	}

	private isUnchanged(key: string, fence: { generation: number; keyVersion: number }) {
		return fence.generation === this.generation && fence.keyVersion === (this.keyVersions.get(key) ?? 0);
	}

	private isFresh(expiresAt: number | undefined) {
		if (this.maxAge === undefined) return true;

		return expiresAt !== undefined && performance.now() < expiresAt;
	}

	/** Whether a value read or written since `fence` was taken may go into local memory */
	private canStore(key: string, fence: { generation: number; keyVersion: number }, expiresAt: number | null) {
		return this.listening && this.isUnchanged(key, fence) && (expiresAt === null || performance.now() < expiresAt);
	}

	private async storeLocal(key: string, value: unknown, expiresAt: number | null) {
		if (expiresAt !== null) this.deadlines.set(key, expiresAt);
		await this.local.set(key, value);
	}

	private deadline() {
		return this.maxAge === undefined ? null : performance.now() + this.maxAge;
	}

	private bumpKey(key: string) {
		if (this.keyVersions.size >= MAX_KEY_VERSIONS) {
			this.bumpAll();
		}

		this.keyVersions.set(key, (this.keyVersions.get(key) ?? 0) + 1);
	}

	/** Also resets the per-key versions, which keeps that map from growing; fences fail on `generation` */
	private bumpAll() {
		this.generation++;
		this.keyVersions.clear();
	}
}
