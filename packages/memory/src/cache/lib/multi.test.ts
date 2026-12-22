import { Redis } from 'ioredis';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type BusLocal, createBus } from '../../index.js';
import type { CacheConfigLocal } from '../types/config.js';
import { CacheLocal } from './local.js';
import { CacheMulti } from './multi.js';
import { CacheRedis } from './redis.js';

vi.mock('../../bus/index.js');
vi.mock('./local.js');
vi.mock('./redis.js');
vi.mock('ioredis');

const mockLocalConfig = {
	maxKeys: 5,
	ttl: 1000,
};

const mockRedisConfig = {
	namespace: 'test',
	redis: new Redis(),
};

const mockKey = 'mock-key';

const mockBus = {
	subscribe: vi.fn().mockResolvedValue(undefined),
	publish: vi.fn(),
	onConnectionChange: vi.fn(),
} as unknown as BusLocal;

function deferred() {
	let resolve!: () => void;
	const promise = new Promise<void>((r) => (resolve = r));
	return { promise, resolve };
}

/** Lets a test pause a Redis call midway, to line up a race with another call */
type Pause = Partial<Record<'localGet' | 'get' | 'set' | 'delete' | 'clear', Promise<void> | undefined>>;

let cache: CacheMulti;
let local: Map<string, unknown>;
let remote: Map<string, unknown>;
let pause: Pause;
let setConnected: (connected: boolean) => Promise<void>;

/**
 * Builds a cache whose local and Redis layers are backed by maps. A paused Redis read captures the
 * value when it starts and replies when released; a paused write or delete lands when released.
 */
async function createCache(localConfig: Omit<CacheConfigLocal, 'type'> = mockLocalConfig) {
	const instance = new CacheMulti({ local: localConfig, redis: mockRedisConfig });

	vi.mocked(instance['local'].get).mockImplementation(async (key) => {
		const value = local.get(key);
		await pause.localGet;
		return value as any;
	});

	vi.mocked(instance['local'].set).mockImplementation(async (key, value) => void local.set(key, value));
	vi.mocked(instance['local'].delete).mockImplementation(async (key) => void local.delete(key));
	vi.mocked(instance['local'].clear).mockImplementation(async () => local.clear());

	vi.mocked(instance['redis'].get).mockImplementation(async (key) => {
		const value = remote.get(key);
		await pause.get;
		return value as any;
	});

	vi.mocked(instance['redis'].set).mockImplementation(async (key, value) => {
		await pause.set;
		remote.set(key, value);
	});

	vi.mocked(instance['redis'].delete).mockImplementation(async (key) => {
		await pause.delete;
		remote.delete(key);
	});

	vi.mocked(instance['redis'].clear).mockImplementation(async () => {
		await pause.clear;
		remote.clear();
	});

	const confirm = vi.mocked((mockBus as any).onConnectionChange).mock.calls.at(-1)![0];

	return { instance, confirm };
}

/** Lets pending promise callbacks run, so a paused call reaches its pause */
const flush = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(async () => {
	vi.mocked(createBus).mockReturnValue(mockBus as any);

	local = new Map();
	remote = new Map();
	pause = {};

	({ instance: cache, confirm: setConnected } = await createCache());

	// The subscriber confirms the clear channel on a live connection
	await setConnected(true);
});

afterEach(() => {
	vi.clearAllMocks();
	vi.restoreAllMocks();
});

describe('constructor', () => {
	test('Creates local and redis cache handlers', async () => {
		expect(CacheLocal).toBeCalledWith(mockLocalConfig);
		expect(cache['local']).toBeInstanceOf(CacheLocal);

		expect(CacheRedis).toBeCalledWith(mockRedisConfig);
		expect(cache['redis']).toBeInstanceOf(CacheRedis);
	});

	test('Creates a redis bus', () => {
		expect(createBus).toHaveBeenCalledWith({
			type: 'redis',
			redis: mockRedisConfig.redis,
			namespace: mockRedisConfig.namespace,
		});
	});
});

describe('get', () => {
	test('Reads redis once, then serves the local copy', async () => {
		remote.set(mockKey, 'value');

		expect(await cache.get(mockKey)).toBe('value');
		expect(await cache.get(mockKey)).toBe('value');
		expect(cache['redis'].get).toHaveBeenCalledOnce();
	});

	test('Keeps plain values in local memory', async () => {
		remote.set(mockKey, 'value');
		await cache.get(mockKey);

		expect(await cache['local'].get(mockKey)).toBe('value');
	});

	test('Does not copy redis reads into local memory without a local expiry', async () => {
		const { instance, confirm } = await createCache({ maxKeys: 5 });
		await confirm(true);
		remote.set(mockKey, 'value');

		await instance.get(mockKey);
		await instance.get(mockKey);

		expect(local.size).toBe(0);
		expect(instance['redis'].get).toHaveBeenCalledTimes(2);
	});

	test('Falls back to redis when a clear arrives during the local lookup', async () => {
		local.set(mockKey, 'old');
		cache['deadlines'].set(mockKey, performance.now() + 1000);
		remote.set(mockKey, 'new');
		const lookup = deferred();
		pause.localGet = lookup.promise;

		const pending = cache.get(mockKey);
		await flush();
		await cache['onMessageClear']({ type: 'clear', origin: 'other-process', key: mockKey });
		lookup.resolve();

		expect(await pending).toBe('new');
	});

	test('Does not let a refill during the lookup make the old value look fresh', async () => {
		const now = vi.spyOn(performance, 'now').mockReturnValue(0);
		local.set(mockKey, 'old');
		cache['deadlines'].set(mockKey, 500);
		const lookup = deferred();
		pause.localGet = lookup.promise;

		now.mockReturnValue(600);
		const pending = cache.get(mockKey);
		await flush();

		// Another lookup refills the key in the meantime
		local.set(mockKey, 'new');
		cache['deadlines'].set(mockKey, 1600);
		remote.set(mockKey, 'new');
		lookup.resolve();

		expect(await pending).toBe('new');
		expect(cache['redis'].get).toHaveBeenCalledOnce();
	});

	test('Accepts a maxKeys of 0, which means no limit', async () => {
		await expect(createCache({ maxKeys: 0, ttl: 1000 })).resolves.toBeDefined();
	});

	test('Keeps every local copy usable with a maxKeys of 0', async () => {
		const { instance, confirm } = await createCache({ maxKeys: 0, ttl: 1000 });
		await confirm(true);

		for (let i = 0; i <= 10_000; i++) remote.set(`key-${i}`, i);
		for (let i = 0; i <= 10_000; i++) await instance.get(`key-${i}`);
		vi.mocked(instance['redis'].get).mockClear();

		expect(await instance.get('key-0')).toBe(0);
		expect(instance['redis'].get).not.toHaveBeenCalled();
	});

	test('Treats a local value without a deadline as expired', async () => {
		local.set(mockKey, 'old');
		remote.set(mockKey, 'new');

		expect(await cache.get(mockKey)).toBe('new');
	});

	test('Does not copy into local memory when the key is missing in redis', async () => {
		expect(await cache.get(mockKey)).toBeUndefined();
		expect(local.size).toBe(0);
	});

	test('Does not keep a value read before a clear from another process arrived', async () => {
		remote.set(mockKey, 'old');
		const read = deferred();
		pause.get = read.promise;

		const pending = cache.get(mockKey);
		await flush();
		remote.set(mockKey, 'new');
		await cache['onMessageClear']({ type: 'clear', origin: 'other-process', key: mockKey });
		read.resolve();

		expect(await pending).toBe('old');
		pause.get = undefined;
		expect(await cache.get(mockKey)).toBe('new');
	});

	test('Keeps a value when a clear for another key arrives during the read', async () => {
		remote.set(mockKey, 'value');
		const read = deferred();
		pause.get = read.promise;

		const pending = cache.get(mockKey);
		await flush();
		await cache['onMessageClear']({ type: 'clear', origin: 'other-process', key: 'other-key' });
		read.resolve();
		await pending;

		expect(local.has(mockKey)).toBe(true);
	});

	test('Does not copy into local memory when the subscriber drops during the read', async () => {
		remote.set(mockKey, 'value');
		const read = deferred();
		pause.get = read.promise;

		const pending = cache.get(mockKey);
		await flush();
		await setConnected(false);
		await setConnected(true);
		read.resolve();
		await pending;

		expect(local.size).toBe(0);
	});

	test('Skips local memory while the subscriber is down', async () => {
		remote.set(mockKey, 'value');
		await cache.get(mockKey);

		await setConnected(false);
		expect(local.size).toBe(0);

		expect(await cache.get(mockKey)).toBe('value');
		expect(local.size).toBe(0);
	});

	test('Uses local memory again once the subscriber is back', async () => {
		remote.set(mockKey, 'value');
		await setConnected(false);
		await setConnected(true);

		await cache.get(mockKey);
		expect(local.has(mockKey)).toBe(true);
	});

	test('Skips local memory until the subscriber confirms the clear channel', async () => {
		const { instance } = await createCache();
		remote.set(mockKey, 'value');

		expect(await instance.get(mockKey)).toBe('value');
		expect(instance['local'].get).not.toHaveBeenCalled();
		expect(local.size).toBe(0);
	});

	test('Handles a failed first subscription and waits for the subscriber to confirm', async () => {
		vi.mocked((mockBus as any).subscribe).mockRejectedValueOnce(new Error("Stream isn't writeable"));
		const { instance, confirm } = await createCache();
		await flush();

		expect(instance['listening']).toBe(false);

		await confirm(true);
		expect(instance['listening']).toBe(true);
	});

	describe('with a local expiry', () => {
		let now: ReturnType<typeof vi.spyOn>;

		beforeEach(async () => {
			now = vi.spyOn(performance, 'now').mockReturnValue(0);
			({ instance: cache, confirm: setConnected } = await createCache({ ...mockLocalConfig, ttl: 1000 }));
			await setConnected(true);
			remote.set(mockKey, 'value');
		});

		test('Serves the local copy until the expiry, counted from when the read started', async () => {
			const read = deferred();
			pause.get = read.promise;

			const pending = cache.get(mockKey);
			await flush();
			now.mockReturnValue(400);
			read.resolve();
			await pending;
			pause.get = undefined;

			now.mockReturnValue(999);
			await cache.get(mockKey);
			expect(cache['redis'].get).toHaveBeenCalledOnce();

			now.mockReturnValue(1000);
			await cache.get(mockKey);
			expect(cache['redis'].get).toHaveBeenCalledTimes(2);
		});

		test('Does not keep a reply that arrives after the expiry', async () => {
			const read = deferred();
			pause.get = read.promise;

			const pending = cache.get(mockKey);
			await flush();
			now.mockReturnValue(1001);
			read.resolve();
			await pending;

			expect(local.size).toBe(0);
		});
	});
});

describe('set', () => {
	test('Writes both caches, then serves the local copy', async () => {
		await cache.set(mockKey, 'value');

		expect(remote.get(mockKey)).toBe('value');
		expect(await cache.get(mockKey)).toBe('value');
		expect(cache['redis'].get).not.toHaveBeenCalled();
	});

	test('Stores the value as it was passed, even if the caller changes it during the write', async () => {
		const write = deferred();
		pause.set = write.promise;
		const value = { admin: false };

		const pending = cache.set(mockKey, value);
		await flush();
		value.admin = true;
		write.resolve();
		await pending;

		expect(remote.get(mockKey)).toEqual({ admin: false });
		expect(await cache.get(mockKey)).toEqual({ admin: false });
	});

	test('Serves its own writes locally with a ttl of 0, which means no expiry', async () => {
		const { instance, confirm } = await createCache({ maxKeys: 5, ttl: 0 });
		await confirm(true);

		await instance.set(mockKey, 'value');

		expect(await instance.get(mockKey)).toBe('value');
		expect(instance['redis'].get).not.toHaveBeenCalled();
	});

	test('Does not let a read that started before the write restore the older value', async () => {
		remote.set(mockKey, 'old');
		const read = deferred();
		pause.get = read.promise;

		const pendingRead = cache.get(mockKey);
		await flush();
		await cache.set(mockKey, 'new');
		read.resolve();
		await pendingRead;

		pause.get = undefined;
		expect(await cache.get(mockKey)).toBe('new');
	});

	test('Does not let a read that started during the write restore the older value', async () => {
		remote.set(mockKey, 'old');
		const write = deferred();
		const read = deferred();
		pause.set = write.promise;
		pause.get = read.promise;

		const pendingWrite = cache.set(mockKey, 'new');
		await flush();
		const pendingRead = cache.get(mockKey);
		await flush();
		write.resolve();
		await pendingWrite;
		read.resolve();
		expect(await pendingRead).toBe('old');

		pause.get = undefined;
		expect(await cache.get(mockKey)).toBe('new');
	});

	test('Only writes redis while the subscriber is down', async () => {
		await setConnected(false);
		await cache.set(mockKey, 'value');

		expect(remote.get(mockKey)).toBe('value');
		expect(local.size).toBe(0);
	});

	test('Drops the local copy when a clear for the same key arrives during the write', async () => {
		local.set(mockKey, 'older');
		const write = deferred();
		pause.set = write.promise;

		const pending = cache.set(mockKey, 'value');
		await flush();
		await cache['onMessageClear']({ type: 'clear', origin: 'other-process', key: mockKey });
		write.resolve();
		await pending;

		expect(local.has(mockKey)).toBe(false);
	});

	test('Does not keep another key cold', async () => {
		remote.set(mockKey, 'value');
		const read = deferred();
		pause.get = read.promise;

		const pending = cache.get(mockKey);
		await flush();
		await cache.set('other-key', 'other');
		read.resolve();
		await pending;

		expect(local.has(mockKey)).toBe(true);
	});
});

describe('per-key versions', () => {
	test('Are capped, and the reset still fences pending reads', async () => {
		remote.set(mockKey, 'old');
		const read = deferred();
		pause.get = read.promise;

		const pending = cache.get(mockKey);
		await flush();

		for (let i = 0; i <= 10_000; i++) cache['bumpKey'](`key-${i}`);
		expect(cache['keyVersions'].size).toBeLessThanOrEqual(10_000);

		read.resolve();
		await pending;
		expect(local.has(mockKey)).toBe(false);
	});
});

describe('delete', () => {
	test('Deletes from both caches', async () => {
		await cache.set(mockKey, 'value');
		await cache.delete(mockKey);

		expect(remote.has(mockKey)).toBe(false);
		expect(local.has(mockKey)).toBe(false);
	});

	test.each([
		['finishes before', false],
		['replies after', true],
	])('Does not let a read that started during the delete and %s it restore the value', async (_, replyLate) => {
		remote.set(mockKey, 'old');
		const removal = deferred();
		const read = deferred();
		pause.delete = removal.promise;
		if (replyLate) pause.get = read.promise;

		const pendingDelete = cache.delete(mockKey);
		await flush();
		const pendingRead = cache.get(mockKey);
		await flush();
		removal.resolve();
		await pendingDelete;
		read.resolve();
		await pendingRead;

		pause.get = undefined;
		expect(await cache.get(mockKey)).toBeUndefined();
	});
});

describe('has', () => {
	test('Checks if redis has the value cached', async () => {
		vi.mocked(cache['redis'].has).mockResolvedValue(true);
		const result = await cache.has(mockKey);
		expect(cache['redis'].has).toHaveBeenCalledWith(mockKey);
		expect(result).toBe(true);
	});
});

describe('acquireLock', () => {
	test('Delegates to redis cache', async () => {
		const mockLock = { release: vi.fn(), extend: vi.fn() };
		vi.mocked(cache['redis'].acquireLock).mockResolvedValue(mockLock as any);

		const result = await cache.acquireLock(mockKey);
		expect(cache['redis'].acquireLock).toHaveBeenCalledWith(mockKey);
		expect(result).toBe(mockLock);
	});
});

describe('usingLock', () => {
	test('Delegates to redis cache', async () => {
		const mockCallback = vi.fn().mockResolvedValue('result');
		vi.mocked(cache['redis'].usingLock).mockResolvedValue('result');

		const result = await cache.usingLock(mockKey, mockCallback);
		expect(cache['redis'].usingLock).toHaveBeenCalledWith(mockKey, mockCallback);
		expect(result).toBe('result');
	});
});

describe('clear', () => {
	test('Clears both caches', async () => {
		await cache.set(mockKey, 'value');
		const result = await cache.clear();

		expect(remote.size).toBe(0);
		expect(local.size).toBe(0);
		expect(result).toBeUndefined();
	});

	test.each([
		['finishes before', false],
		['replies after', true],
	])('Does not let a read that started during the clear and %s it restore a value', async (_, replyLate) => {
		remote.set(mockKey, 'old');
		const clearing = deferred();
		const read = deferred();
		pause.clear = clearing.promise;
		if (replyLate) pause.get = read.promise;

		const pendingClear = cache.clear();
		await flush();
		const pendingRead = cache.get(mockKey);
		await flush();
		clearing.resolve();
		await pendingClear;
		read.resolve();
		await pendingRead;

		pause.get = undefined;
		expect(await cache.get(mockKey)).toBeUndefined();
	});

	test('Does not keep a value whose read overlapped a clear on this process', async () => {
		remote.set(mockKey, 'old');
		const read = deferred();
		pause.get = read.promise;

		const pendingRead = cache.get(mockKey);
		await flush();
		await cache.clear();
		remote.set(mockKey, 'new');
		read.resolve();
		await pendingRead;

		pause.get = undefined;
		expect(await cache.get(mockKey)).toBe('new');
	});
});

describe('onMessageClear', () => {
	test('Ignores messages from self', async () => {
		await cache.set(mockKey, 'value');
		await cache['onMessageClear']({ type: 'clear', origin: cache['processId'] });

		expect(local.has(mockKey)).toBe(true);
	});

	test('Clears specific key if provided in payload', async () => {
		await cache.set(mockKey, 'value');
		await cache.set('other-key', 'other');
		await cache['onMessageClear']({ type: 'clear', origin: 'other-process', key: mockKey });

		expect(local.has(mockKey)).toBe(false);
		expect(local.has('other-key')).toBe(true);
	});

	test('Clears all keys if key is undefined', async () => {
		await cache.set(mockKey, 'value');
		await cache.set('other-key', 'other');
		await cache['onMessageClear']({ type: 'clear', origin: 'other-process' });

		expect(local.size).toBe(0);
	});
});
