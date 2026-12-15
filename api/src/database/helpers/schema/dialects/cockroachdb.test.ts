import type { Knex } from 'knex';
import { describe, expect, test, vi } from 'vitest';
import { SchemaHelperCockroachDb } from './cockroachdb.js';

vi.mock('../../index.js', () => ({
	getDatabaseClient: vi.fn(),
}));

describe('SchemaHelperCockroachDb', () => {
	function createHelper() {
		const mockKnex = { raw: vi.fn() } as unknown as Knex;
		const helper = new SchemaHelperCockroachDb(mockKnex);
		return { helper, mockKnex };
	}

	describe('getVersion', () => {
		function helperReturning(version: unknown) {
			const mockKnex = { raw: vi.fn(), select: vi.fn().mockResolvedValue([{ version }]) } as unknown as Knex;
			return new SchemaHelperCockroachDb(mockKnex);
		}

		test('reads the version with version() as version', async () => {
			const rawResult = Symbol('raw');
			const mockRaw = vi.fn().mockReturnValue(rawResult);
			const mockSelect = vi.fn().mockResolvedValue([]);
			const helper = new SchemaHelperCockroachDb({ raw: mockRaw, select: mockSelect } as unknown as Knex);

			await helper.getVersion();

			expect(mockRaw).toHaveBeenCalledWith('version() as version');
			expect(mockSelect).toHaveBeenCalledWith(rawResult);
		});

		// Version strings as the server returns them
		test.each([
			[
				'CockroachDB CCL v25.3.7 (aarch64-unknown-linux-gnu, built 2026/01/07 18:33:03, go1.23.12 X:nocoverageredesign)',
				{ version: '25.3', vendor: null },
			],
			[
				'CockroachDB CCL v23.1.11 (x86_64-pc-linux-gnu, built 2023/09/27 01:53:43, go1.19.10)',
				{ version: '23.1', vendor: null },
			],
		])('reduces %s to its major and minor version', async (raw, expected) => {
			await expect(helperReturning(raw).getVersion()).resolves.toStrictEqual(expected);
		});

		test('returns null when the version can not be read', async () => {
			await expect(helperReturning(undefined).getVersion()).resolves.toBeNull();
			await expect(helperReturning('CockroachDB CCL').getVersion()).resolves.toBeNull();
		});

		test('returns null on query error', async () => {
			const mockSelect = vi.fn().mockRejectedValue(new Error('Connection failed'));
			const helper = new SchemaHelperCockroachDb({ raw: vi.fn(), select: mockSelect } as unknown as Knex);

			await expect(helper.getVersion()).resolves.toBeNull();
		});
	});

	describe('getDatabaseSize', () => {
		test('returns database size in bytes', async () => {
			const rawCurrentDb = Symbol('raw-current-db');
			const rawSizeExpr = Symbol('raw-size-expr');
			const rawShowRanges = Symbol('raw-show-ranges');

			const mockRaw = vi
				.fn()
				.mockReturnValueOnce(rawCurrentDb)
				.mockReturnValueOnce(rawSizeExpr)
				.mockReturnValueOnce(rawShowRanges);

			const mockFrom = vi.fn().mockResolvedValue([{ size: 104857600 }]);

			const mockSelect = vi
				.fn()
				.mockResolvedValueOnce([{ current_database: 'testdb' }])
				.mockReturnValueOnce({ from: mockFrom });

			const mockKnex = { raw: mockRaw, select: mockSelect } as unknown as Knex;
			const helper = new SchemaHelperCockroachDb(mockKnex);

			const result = await helper.getDatabaseSize();

			expect(result).toBe(104857600);
			expect(mockRaw).toHaveBeenNthCalledWith(1, 'current_database()');
			expect(mockSelect).toHaveBeenNthCalledWith(1, rawCurrentDb);
			expect(mockRaw).toHaveBeenNthCalledWith(2, 'round(SUM(range_size_mb) * 1024 * 1024, 0) AS size');
			expect(mockSelect).toHaveBeenNthCalledWith(2, rawSizeExpr);
			expect(mockRaw).toHaveBeenNthCalledWith(3, '[SHOW RANGES FROM database ?? WITH DETAILS]', ['testdb']);
			expect(mockFrom).toHaveBeenCalledWith(rawShowRanges);
		});

		test('returns null when size is falsy', async () => {
			const mockFrom = vi.fn().mockResolvedValue([{ size: null }]);

			const mockSelect = vi
				.fn()
				.mockResolvedValueOnce([{ current_database: 'testdb' }])
				.mockReturnValueOnce({ from: mockFrom });

			const mockKnex = { raw: vi.fn(), select: mockSelect } as unknown as Knex;
			const helper = new SchemaHelperCockroachDb(mockKnex);

			const result = await helper.getDatabaseSize();

			expect(result).toBeNull();
		});

		test('returns null on query error', async () => {
			const mockSelect = vi.fn().mockRejectedValue(new Error('Connection failed'));
			const mockKnex = { raw: vi.fn(), select: mockSelect } as unknown as Knex;
			const helper = new SchemaHelperCockroachDb(mockKnex);

			const result = await helper.getDatabaseSize();

			expect(result).toBeNull();
		});
	});

	describe('createIndex', () => {
		test('creates a standard index without options', async () => {
			const { helper, mockKnex } = createHelper();
			await helper.createIndex('users', 'email');

			expect(mockKnex.raw).toHaveBeenCalledWith('CREATE INDEX ?? ON ?? (??)', ['users_email_index', 'users', 'email']);
		});

		test('creates a unique index when unique option is true', async () => {
			const { helper, mockKnex } = createHelper();
			await helper.createIndex('users', 'email', { unique: true });

			expect(mockKnex.raw).toHaveBeenCalledWith('CREATE UNIQUE INDEX ?? ON ?? (??)', [
				'users_email_unique',
				'users',
				'email',
			]);
		});

		test('creates a standard index when unique option is false', async () => {
			const { helper, mockKnex } = createHelper();
			await helper.createIndex('products', 'sku', { unique: false });

			expect(mockKnex.raw).toHaveBeenCalledWith('CREATE INDEX ?? ON ?? (??)', [
				'products_sku_index',
				'products',
				'sku',
			]);
		});

		test('creates a concurrent index when attemptConcurrentIndex is true', async () => {
			const { helper, mockKnex } = createHelper();
			await helper.createIndex('orders', 'status', { attemptConcurrentIndex: true });

			expect(mockKnex.raw).toHaveBeenCalledWith('CREATE INDEX CONCURRENTLY ?? ON ?? (??)', [
				'orders_status_index',
				'orders',
				'status',
			]);
		});

		test('creates a concurrent unique index when both options are true', async () => {
			const { helper, mockKnex } = createHelper();
			await helper.createIndex('users', 'username', { attemptConcurrentIndex: true, unique: true });

			expect(mockKnex.raw).toHaveBeenCalledWith('CREATE UNIQUE INDEX CONCURRENTLY ?? ON ?? (??)', [
				'users_username_unique',
				'users',
				'username',
			]);
		});

		test('creates a concurrent standard index when attemptConcurrentIndex is true and unique is false', async () => {
			const { helper, mockKnex } = createHelper();
			await helper.createIndex('posts', 'author_id', { attemptConcurrentIndex: true, unique: false });

			expect(mockKnex.raw).toHaveBeenCalledWith('CREATE INDEX CONCURRENTLY ?? ON ?? (??)', [
				'posts_author_id_index',
				'posts',
				'author_id',
			]);
		});

		test('handles empty options object', async () => {
			const { helper, mockKnex } = createHelper();
			await helper.createIndex('categories', 'name', {});

			expect(mockKnex.raw).toHaveBeenCalledWith('CREATE INDEX ?? ON ?? (??)', [
				'categories_name_index',
				'categories',
				'name',
			]);
		});

		test('works with different collection and field names', async () => {
			const { helper, mockKnex } = createHelper();
			await helper.createIndex('my_custom_table', 'my_custom_column');

			expect(mockKnex.raw).toHaveBeenCalledWith('CREATE INDEX ?? ON ?? (??)', [
				'my_custom_table_my_custom_column_index',
				'my_custom_table',
				'my_custom_column',
			]);
		});
	});
});
