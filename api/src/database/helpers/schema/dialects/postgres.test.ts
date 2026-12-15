import type { Knex } from 'knex';
import { describe, expect, test, vi } from 'vitest';
import { SchemaHelperPostgres } from './postgres.js';

vi.mock('../../index.js', () => ({
	getDatabaseClient: vi.fn(),
}));

describe('SchemaHelperPostgres', () => {
	function createHelper() {
		const mockKnex = { raw: vi.fn() } as unknown as Knex;
		const helper = new SchemaHelperPostgres(mockKnex);
		return { helper, mockKnex };
	}

	describe('getVersion', () => {
		function helperReturning(version: unknown) {
			const mockKnex = { raw: vi.fn(), select: vi.fn().mockResolvedValue([{ version }]) } as unknown as Knex;
			return new SchemaHelperPostgres(mockKnex);
		}

		test('reads the server_version setting', async () => {
			const rawResult = Symbol('raw');
			const mockRaw = vi.fn().mockReturnValue(rawResult);
			const mockSelect = vi.fn().mockResolvedValue([]);
			const helper = new SchemaHelperPostgres({ raw: mockRaw, select: mockSelect } as unknown as Knex);

			await helper.getVersion();

			expect(mockRaw).toHaveBeenCalledWith("current_setting('server_version') as version");
			expect(mockSelect).toHaveBeenCalledWith(rawResult);
		});

		// Version strings as the server returns them
		test.each([
			['18.1', { version: '18.1', vendor: null }],
			['16.4 (Debian 16.4-1.pgdg120+1)', { version: '16.4', vendor: null }],
			['13.16 (Ubuntu 13.16-1.pgdg22.04+1)', { version: '13.16', vendor: null }],
		])('reduces %s to its major and minor version', async (raw, expected) => {
			await expect(helperReturning(raw).getVersion()).resolves.toStrictEqual(expected);
		});

		test('returns null when the version can not be read', async () => {
			await expect(helperReturning(undefined).getVersion()).resolves.toBeNull();
			await expect(helperReturning('devel').getVersion()).resolves.toBeNull();
		});

		test('returns null on query error', async () => {
			const mockSelect = vi.fn().mockRejectedValue(new Error('Connection failed'));
			const helper = new SchemaHelperPostgres({ raw: vi.fn(), select: mockSelect } as unknown as Knex);

			await expect(helper.getVersion()).resolves.toBeNull();
		});
	});

	describe('getDatabaseSize', () => {
		test('returns database size in bytes', async () => {
			const rawResult = Symbol('raw');
			const mockRaw = vi.fn().mockReturnValue(rawResult);
			const mockSelect = vi.fn().mockResolvedValue([{ size: 1048576 }]);
			const mockKnex = { raw: mockRaw, select: mockSelect } as unknown as Knex;
			const helper = new SchemaHelperPostgres(mockKnex);

			const result = await helper.getDatabaseSize();

			expect(result).toBe(1048576);
			expect(mockRaw).toHaveBeenCalledWith('pg_database_size(current_database()) as size');
			expect(mockSelect).toHaveBeenCalledWith(rawResult);
		});

		test('returns null when size is falsy', async () => {
			const mockSelect = vi.fn().mockResolvedValue([{ size: null }]);
			const mockKnex = { raw: vi.fn(), select: mockSelect } as unknown as Knex;
			const helper = new SchemaHelperPostgres(mockKnex);

			const result = await helper.getDatabaseSize();

			expect(result).toBeNull();
		});

		test('returns null on query error', async () => {
			const mockSelect = vi.fn().mockRejectedValue(new Error('Permission denied'));
			const mockKnex = { raw: vi.fn(), select: mockSelect } as unknown as Knex;
			const helper = new SchemaHelperPostgres(mockKnex);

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
