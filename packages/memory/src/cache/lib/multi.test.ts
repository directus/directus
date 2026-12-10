import { Redis } from 'ioredis';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type BusLocal, createBus } from '../../index.js';
import { CacheLocal } from './local.js';
import { CacheMulti } from './multi.js';
import { CacheRedis } from './redis.js';

vi.mock('../../bus/index.js');
vi.mock('../../utils/index.js');
vi.mock('./local.js');
vi.mock('./redis.js');
vi.mock('ioredis');

let cache: CacheMulti;

const mockLocalConfig = {
	maxKeys: 5,
};

const mockRedisConfig = {
	namespace: 'test',
	redis: new Redis(),
};

const mockKey = 'mock-key';
const mockValue = 15;
const mockLocalValue = 'mock-local-value';
const mockRedisValue = 'mock-redis-value';

const mockBus = {
	subscribe: vi.fn().mockResolvedValue(undefined),
	publish: vi.fn(),
	onConnectionChange: vi.fn(),
} as unknown as BusLocal;

let setConnected: (connected: boolean) => Promise<void>;

beforeEach(async () => {
	vi.mocked(createBus).mockReturnValue(mockBus as any);

	cache = new CacheMulti({
		local: mockLocalConfig,
		redis: mockRedisConfig,
	});

	setConnected = vi.mocked((mockBus as any).onConnectionChange).mock.calls[0]![0];

	// The subscriber confirms the clear channel on a live connection
	await setConnected(true);
	vi.mocked(cache['local'].clear).mockClear();

	vi.mocked(cache['local'].get).mockResolvedValue(mockLocalValue);
	vi.mocked(cache['redis'].get).mockResolvedValue(mockRedisValue);
});

afterEach(() => {
	vi.clearAllMocks();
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

		// expect(cache['bus']).instanceOf();
	});
});

describe('get', () => {
	test('Returns local value if exists', async () => {
		const result = await cache.get(mockKey);
		expect(cache['local'].get).toHaveBeenCalledWith(mockKey);
		expect(result).toBe(mockLocalValue);
	});

	test('Returns redis value if local is undefined', async () => {
		vi.mocked(cache['local'].get).mockResolvedValue(undefined);
		const result = await cache.get(mockKey);
		expect(cache['local'].get).toHaveBeenCalledWith(mockKey);
		expect(cache['redis'].get).toHaveBeenCalledWith(mockKey);
		expect(result).toBe(mockRedisValue);
	});

	test('Copies the redis value into local memory', async () => {
		vi.mocked(cache['local'].get).mockResolvedValue(undefined);
		await cache.get(mockKey);
		expect(cache['local'].set).toHaveBeenCalledWith(mockKey, mockRedisValue);
	});

	test('Does not copy into local memory when the key is missing in redis', async () => {
		vi.mocked(cache['local'].get).mockResolvedValue(undefined);
		vi.mocked(cache['redis'].get).mockResolvedValue(undefined);
		await cache.get(mockKey);
		expect(cache['local'].set).not.toHaveBeenCalled();
	});

	test('Does not copy into local memory when a clear arrives during the redis read', async () => {
		vi.mocked(cache['local'].get).mockResolvedValue(undefined);

		vi.mocked(cache['redis'].get).mockImplementation(async () => {
			await cache['onMessageClear']({ type: 'clear', origin: 'other-process' });
			return mockRedisValue;
		});

		const result = await cache.get(mockKey);
		expect(result).toBe(mockRedisValue);
		expect(cache['local'].set).not.toHaveBeenCalled();
	});

	test('Does not copy into local memory when the subscriber drops during the redis read', async () => {
		vi.mocked(cache['local'].get).mockResolvedValue(undefined);

		vi.mocked(cache['redis'].get).mockImplementation(async () => {
			await setConnected(false);
			await setConnected(true);
			return mockRedisValue;
		});

		await cache.get(mockKey);
		expect(cache['local'].set).not.toHaveBeenCalled();
	});

	test('Skips local memory while the subscriber is down', async () => {
		await setConnected(false);
		expect(cache['local'].clear).toHaveBeenCalled();

		const result = await cache.get(mockKey);
		expect(result).toBe(mockRedisValue);
		expect(cache['local'].get).not.toHaveBeenCalled();
		expect(cache['local'].set).not.toHaveBeenCalled();
	});

	test('Uses local memory again once the subscriber is back', async () => {
		await setConnected(false);
		await setConnected(true);

		const result = await cache.get(mockKey);
		expect(result).toBe(mockLocalValue);
	});

	test('Skips local memory until the subscriber confirms the clear channel', async () => {
		const fresh = new CacheMulti({ local: mockLocalConfig, redis: mockRedisConfig });
		vi.mocked(fresh['redis'].get).mockResolvedValue(mockRedisValue);

		const result = await fresh.get(mockKey);
		expect(result).toBe(mockRedisValue);
		expect(fresh['local'].get).not.toHaveBeenCalled();
		expect(fresh['local'].set).not.toHaveBeenCalled();
	});

	test('Handles a failed first subscription and waits for the subscriber to confirm', async () => {
		vi.mocked((mockBus as any).subscribe).mockRejectedValueOnce(new Error("Stream isn't writeable"));
		const fresh = new CacheMulti({ local: mockLocalConfig, redis: mockRedisConfig });
		const confirm = vi.mocked((mockBus as any).onConnectionChange).mock.calls.at(-1)![0];
		await new Promise((resolve) => setImmediate(resolve));

		expect(fresh['listening']).toBe(false);

		await confirm(true);
		expect(fresh['listening']).toBe(true);
	});

	test('Does not copy into local memory when a write on this process overlaps the redis read', async () => {
		vi.mocked(cache['local'].get).mockResolvedValue(undefined);

		vi.mocked(cache['redis'].get).mockImplementation(async () => {
			await cache.set(mockKey, 'newer-value');
			return 'older-value';
		});

		await cache.get(mockKey);
		expect(cache['local'].set).not.toHaveBeenCalledWith(mockKey, 'older-value');
		expect(cache['local'].set).toHaveBeenCalledWith(mockKey, 'newer-value');
	});
});

describe('set', () => {
	test('Calls set on both caches', async () => {
		await cache.set(mockKey, mockValue);
		expect(cache['local'].set).toHaveBeenCalledWith(mockKey, mockValue);
		expect(cache['redis'].set).toHaveBeenCalledWith(mockKey, mockValue);
	});

	test('Only writes redis while the subscriber is down', async () => {
		await setConnected(false);
		await cache.set(mockKey, mockValue);
		expect(cache['redis'].set).toHaveBeenCalledWith(mockKey, mockValue);
		expect(cache['local'].set).not.toHaveBeenCalled();
	});

	test('Drops the local copy when a clear arrives during the redis write', async () => {
		vi.mocked(cache['redis'].set).mockImplementation(async () => {
			await cache['onMessageClear']({ type: 'clear', origin: 'other-process', key: 'unrelated-key' });
		});

		await cache.set(mockKey, mockValue);
		expect(cache['local'].set).not.toHaveBeenCalled();
		expect(cache['local'].delete).toHaveBeenCalledWith(mockKey);
	});
});

describe('delete', () => {
	test('Calls delete on both caches in parallel', async () => {
		await cache.delete(mockKey);
		expect(cache['local'].delete).toHaveBeenCalledWith(mockKey);
		expect(cache['redis'].delete).toHaveBeenCalledWith(mockKey);
	});

	test('Drops a value a read copied back while redis was being updated', async () => {
		const order: string[] = [];
		vi.mocked(cache['redis'].delete).mockImplementation(async () => void order.push('redis'));
		vi.mocked(cache['local'].delete).mockImplementation(async () => void order.push('local'));

		await cache.delete(mockKey);
		expect(order.at(-1)).toBe('local');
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
	test('Calls clear for both caches', async () => {
		const result = await cache.clear();
		expect(cache['local'].clear).toHaveBeenCalled();
		expect(cache['redis'].clear).toHaveBeenCalledOnce();
		expect(result).toBeUndefined();
	});

	test('Drops values a read copied back while redis was being cleared', async () => {
		const order: string[] = [];
		vi.mocked(cache['redis'].clear).mockImplementation(async () => void order.push('redis'));
		vi.mocked(cache['local'].clear).mockImplementation(async () => void order.push('local'));

		await cache.clear();
		expect(order.at(-1)).toBe('local');
	});

	test('Does not copy into local memory when the read overlaps a clear on this process', async () => {
		vi.mocked(cache['local'].get).mockResolvedValue(undefined);

		vi.mocked(cache['redis'].get).mockImplementation(async () => {
			await cache.clear();
			return mockRedisValue;
		});

		await cache.get(mockKey);
		expect(cache['local'].set).not.toHaveBeenCalled();
	});
});

describe('onMessageClear', () => {
	test('Ignores messages from self', async () => {
		await cache['onMessageClear']({
			type: 'clear',
			origin: cache['processId'],
		});

		expect(cache['local'].delete).not.toHaveBeenCalled();
		expect(cache['local'].clear).not.toHaveBeenCalled();
	});

	test('Clears specific key if provided in payload', async () => {
		await cache['onMessageClear']({
			type: 'clear',
			origin: 'other-process',
			key: mockKey,
		});

		expect(cache['local'].delete).toHaveBeenCalledWith(mockKey);
		expect(cache['local'].clear).not.toHaveBeenCalled();
	});

	test('Clears all keys if key is undefined', async () => {
		await cache['onMessageClear']({
			type: 'clear',
			origin: 'other-process',
		});

		expect(cache['local'].delete).not.toHaveBeenCalled();
		expect(cache['local'].clear).toHaveBeenCalled();
	});
});
