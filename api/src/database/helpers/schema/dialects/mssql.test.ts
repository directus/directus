import type { Knex } from 'knex';
import { describe, expect, test, vi } from 'vitest';
import { SchemaHelperMSSQL } from './mssql.js';

vi.mock('../../index.js', () => ({
	getDatabaseClient: vi.fn(),
}));

describe('SchemaHelperMSSQL', () => {
	function createHelper() {
		const mockRaw = vi.fn();
		const mockKnex = { raw: mockRaw } as unknown as Knex;
		const helper = new SchemaHelperMSSQL(mockKnex);
		return { helper, mockRaw };
	}

	describe('getVersion', () => {
		function helperReturning(version: unknown) {
			const mockKnex = { raw: vi.fn(), select: vi.fn().mockResolvedValue([{ version }]) } as unknown as Knex;
			return new SchemaHelperMSSQL(mockKnex);
		}

		test('reads the product version as a string', async () => {
			const rawResult = Symbol('raw');
			const mockRaw = vi.fn().mockReturnValue(rawResult);
			const mockSelect = vi.fn().mockResolvedValue([]);
			const helper = new SchemaHelperMSSQL({ raw: mockRaw, select: mockSelect } as unknown as Knex);

			await helper.getVersion();

			expect(mockRaw).toHaveBeenCalledWith("CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(128)) as version");
			expect(mockSelect).toHaveBeenCalledWith(rawResult);
		});

		// Version strings as the server returns them
		test.each([
			['16.0.4135.4', { version: '16.0', vendor: null }],
			['15.0.4322.2', { version: '15.0', vendor: null }],
		])('reduces %s to its major and minor version', async (raw, expected) => {
			await expect(helperReturning(raw).getVersion()).resolves.toStrictEqual(expected);
		});

		test('returns null when the version can not be read', async () => {
			await expect(helperReturning(undefined).getVersion()).resolves.toBeNull();
			await expect(helperReturning('').getVersion()).resolves.toBeNull();
		});

		test('returns null on query error', async () => {
			const mockSelect = vi.fn().mockRejectedValue(new Error('Connection failed'));
			const helper = new SchemaHelperMSSQL({ raw: vi.fn(), select: mockSelect } as unknown as Knex);

			await expect(helper.getVersion()).resolves.toBeNull();
		});
	});

	describe('getDatabaseSize', () => {
		test('returns database size in bytes', async () => {
			const mockRaw = vi.fn().mockResolvedValue([{ size: 8388608 }]);
			const mockKnex = { raw: mockRaw } as unknown as Knex;
			const helper = new SchemaHelperMSSQL(mockKnex);

			const result = await helper.getDatabaseSize();

			expect(result).toBe(8388608);
			expect(mockRaw).toHaveBeenCalledWith('SELECT SUM(size) * 8192 AS size FROM sys.database_files;');
		});

		test('returns null when size is falsy', async () => {
			const mockRaw = vi.fn().mockResolvedValue([{ size: null }]);
			const mockKnex = { raw: mockRaw } as unknown as Knex;
			const helper = new SchemaHelperMSSQL(mockKnex);

			const result = await helper.getDatabaseSize();

			expect(result).toBeNull();
		});

		test('returns null on query error', async () => {
			const mockRaw = vi.fn().mockRejectedValue(new Error('Permission denied'));
			const mockKnex = { raw: mockRaw } as unknown as Knex;
			const helper = new SchemaHelperMSSQL(mockKnex);

			const result = await helper.getDatabaseSize();

			expect(result).toBeNull();
		});
	});

	describe('createIndex', () => {
		test('creates a standard index without options when edition check succeeds', async () => {
			const { helper, mockRaw } = createHelper();
			mockRaw.mockResolvedValueOnce([{ edition: 'Standard Edition' }]);

			await helper.createIndex('users', 'email');

			expect(mockRaw).toHaveBeenNthCalledWith(1, `SELECT SERVERPROPERTY('edition') AS edition`);
			expect(mockRaw).toHaveBeenNthCalledWith(2, 'CREATE INDEX ?? ON ?? (??)', ['users_email_index', 'users', 'email']);
		});

		test('creates a unique index when unique option is true', async () => {
			const { helper, mockRaw } = createHelper();
			mockRaw.mockResolvedValueOnce([{ edition: 'Standard Edition' }]);

			await helper.createIndex('users', 'email', { unique: true });

			expect(mockRaw).toHaveBeenNthCalledWith(1, `SELECT SERVERPROPERTY('edition') AS edition`);

			expect(mockRaw).toHaveBeenNthCalledWith(2, 'CREATE UNIQUE INDEX ?? ON ?? (??)', [
				'users_email_unique',
				'users',
				'email',
			]);
		});

		test('creates a standard index when unique option is false', async () => {
			const { helper, mockRaw } = createHelper();
			mockRaw.mockResolvedValueOnce([{ edition: 'Standard Edition' }]);

			await helper.createIndex('products', 'sku', { unique: false });

			expect(mockRaw).toHaveBeenNthCalledWith(1, `SELECT SERVERPROPERTY('edition') AS edition`);

			expect(mockRaw).toHaveBeenNthCalledWith(2, 'CREATE INDEX ?? ON ?? (??)', [
				'products_sku_index',
				'products',
				'sku',
			]);
		});

		test('creates a blocking index when attemptConcurrentIndex is true but edition is not Enterprise', async () => {
			const { helper, mockRaw } = createHelper();
			mockRaw.mockResolvedValueOnce([{ edition: 'Standard Edition' }]);

			await helper.createIndex('orders', 'status', { attemptConcurrentIndex: true });

			expect(mockRaw).toHaveBeenNthCalledWith(1, `SELECT SERVERPROPERTY('edition') AS edition`);

			expect(mockRaw).toHaveBeenNthCalledWith(2, 'CREATE INDEX ?? ON ?? (??)', [
				'orders_status_index',
				'orders',
				'status',
			]);
		});

		test('creates an online index when attemptConcurrentIndex is true and edition is Enterprise', async () => {
			const { helper, mockRaw } = createHelper();
			mockRaw.mockResolvedValueOnce([{ edition: 'Enterprise Edition' }]);

			await helper.createIndex('orders', 'status', { attemptConcurrentIndex: true });

			expect(mockRaw).toHaveBeenNthCalledWith(1, `SELECT SERVERPROPERTY('edition') AS edition`);

			expect(mockRaw).toHaveBeenNthCalledWith(2, 'CREATE INDEX ?? ON ?? (??) WITH (ONLINE = ON)', [
				'orders_status_index',
				'orders',
				'status',
			]);
		});

		test('creates an online unique index when both options are true and edition is Enterprise', async () => {
			const { helper, mockRaw } = createHelper();
			mockRaw.mockResolvedValueOnce([{ edition: 'Enterprise Edition' }]);

			await helper.createIndex('users', 'username', { attemptConcurrentIndex: true, unique: true });

			expect(mockRaw).toHaveBeenNthCalledWith(1, `SELECT SERVERPROPERTY('edition') AS edition`);

			expect(mockRaw).toHaveBeenNthCalledWith(2, 'CREATE UNIQUE INDEX ?? ON ?? (??) WITH (ONLINE = ON)', [
				'users_username_unique',
				'users',
				'username',
			]);
		});

		test('creates a blocking unique index when attemptConcurrentIndex is true, unique is true, but edition is not Enterprise', async () => {
			const { helper, mockRaw } = createHelper();
			mockRaw.mockResolvedValueOnce([{ edition: 'Developer Edition' }]);

			await helper.createIndex('posts', 'slug', { attemptConcurrentIndex: true, unique: true });

			expect(mockRaw).toHaveBeenNthCalledWith(1, `SELECT SERVERPROPERTY('edition') AS edition`);

			expect(mockRaw).toHaveBeenNthCalledWith(2, 'CREATE UNIQUE INDEX ?? ON ?? (??)', [
				'posts_slug_unique',
				'posts',
				'slug',
			]);
		});

		test('handles empty options object', async () => {
			const { helper, mockRaw } = createHelper();
			mockRaw.mockResolvedValueOnce([{ edition: 'Standard Edition' }]);

			await helper.createIndex('categories', 'name', {});

			expect(mockRaw).toHaveBeenNthCalledWith(1, `SELECT SERVERPROPERTY('edition') AS edition`);

			expect(mockRaw).toHaveBeenNthCalledWith(2, 'CREATE INDEX ?? ON ?? (??)', [
				'categories_name_index',
				'categories',
				'name',
			]);
		});

		test('handles edition check returning undefined', async () => {
			const { helper, mockRaw } = createHelper();
			mockRaw.mockResolvedValueOnce([{ edition: undefined }]);

			await helper.createIndex('orders', 'status', { attemptConcurrentIndex: true });

			expect(mockRaw).toHaveBeenNthCalledWith(1, `SELECT SERVERPROPERTY('edition') AS edition`);

			expect(mockRaw).toHaveBeenNthCalledWith(2, 'CREATE INDEX ?? ON ?? (??)', [
				'orders_status_index',
				'orders',
				'status',
			]);
		});

		test('handles edition check returning non-string value', async () => {
			const { helper, mockRaw } = createHelper();
			mockRaw.mockResolvedValueOnce([{ edition: 123 }]);

			await helper.createIndex('orders', 'status', { attemptConcurrentIndex: true });

			expect(mockRaw).toHaveBeenNthCalledWith(1, `SELECT SERVERPROPERTY('edition') AS edition`);

			expect(mockRaw).toHaveBeenNthCalledWith(2, 'CREATE INDEX ?? ON ?? (??)', [
				'orders_status_index',
				'orders',
				'status',
			]);
		});

		test('handles edition starting with Enterprise but different casing', async () => {
			const { helper, mockRaw } = createHelper();
			mockRaw.mockResolvedValueOnce([{ edition: 'enterprise Edition (64-bit)' }]);

			await helper.createIndex('orders', 'status', { attemptConcurrentIndex: true });

			expect(mockRaw).toHaveBeenNthCalledWith(1, `SELECT SERVERPROPERTY('edition') AS edition`);

			expect(mockRaw).toHaveBeenNthCalledWith(2, 'CREATE INDEX ?? ON ?? (??)', [
				'orders_status_index',
				'orders',
				'status',
			]);
		});

		test('works with different collection and field names', async () => {
			const { helper, mockRaw } = createHelper();
			mockRaw.mockResolvedValueOnce([{ edition: 'Standard Edition' }]);

			await helper.createIndex('my_custom_table', 'my_custom_column');

			expect(mockRaw).toHaveBeenNthCalledWith(1, `SELECT SERVERPROPERTY('edition') AS edition`);

			expect(mockRaw).toHaveBeenNthCalledWith(2, 'CREATE INDEX ?? ON ?? (??)', [
				'my_custom_table_my_custom_column_index',
				'my_custom_table',
				'my_custom_column',
			]);
		});
	});
});
