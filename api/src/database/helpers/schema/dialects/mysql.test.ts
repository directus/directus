import type { Knex } from 'knex';
import { describe, expect, test, vi } from 'vitest';
import { SchemaHelperMySQL } from './mysql.js';

vi.mock('../../index.js', () => ({
	getDatabaseClient: vi.fn(),
}));

describe('SchemaHelperMySQL', () => {
	function createHelper() {
		const mockRaw = vi.fn().mockReturnValue({
			catch: vi.fn().mockResolvedValue(undefined),
		});

		const mockKnex = { raw: mockRaw } as unknown as Knex;
		const helper = new SchemaHelperMySQL(mockKnex);
		return { helper, mockRaw };
	}

	describe('getVersion', () => {
		function helperReturning(version: unknown) {
			const mockKnex = { raw: vi.fn(), select: vi.fn().mockResolvedValue([{ version }]) } as unknown as Knex;
			return new SchemaHelperMySQL(mockKnex);
		}

		test('reads the version with version() as version', async () => {
			const rawResult = Symbol('raw');
			const mockRaw = vi.fn().mockReturnValue(rawResult);
			const mockSelect = vi.fn().mockResolvedValue([]);
			const helper = new SchemaHelperMySQL({ raw: mockRaw, select: mockSelect } as unknown as Knex);

			await helper.getVersion();

			expect(mockRaw).toHaveBeenCalledWith('version() as version');
			expect(mockSelect).toHaveBeenCalledWith(rawResult);
		});

		// Version strings as the server returns them
		test.each([
			['8.4.7', { version: '8.4', vendor: 'mysql' }],
			['8.0.35-0ubuntu0.22.04.1', { version: '8.0', vendor: 'mysql' }],
			['11.8.3-MariaDB-ubu2404', { version: '11.8', vendor: 'mariadb' }],
			['5.5.5-10.11.6-MariaDB-1:10.11.6+maria~ubu2204', { version: '10.11', vendor: 'mariadb' }],
			['8.0.mysql_aurora.3.04.0', { version: '8.0', vendor: 'aurora' }],
		])('reduces %s to its major and minor version', async (raw, expected) => {
			await expect(helperReturning(raw).getVersion()).resolves.toStrictEqual(expected);
		});

		test('returns null when the version can not be read', async () => {
			await expect(helperReturning(undefined).getVersion()).resolves.toBeNull();
			await expect(helperReturning('MariaDB').getVersion()).resolves.toBeNull();
		});

		test('returns null on query error', async () => {
			const mockSelect = vi.fn().mockRejectedValue(new Error('Connection failed'));
			const helper = new SchemaHelperMySQL({ raw: vi.fn(), select: mockSelect } as unknown as Knex);

			await expect(helper.getVersion()).resolves.toBeNull();
		});
	});

	describe('getDatabaseSize', () => {
		test('returns database size in bytes', async () => {
			const rawExpression = Symbol('raw-expression');
			const rawDatabase = Symbol('raw-database');
			const mockRaw = vi.fn().mockReturnValueOnce(rawExpression).mockReturnValueOnce(rawDatabase);
			const mockAs = vi.fn().mockReturnThis();
			const mockWhere = vi.fn().mockReturnValue({ as: mockAs });
			const mockFrom = vi.fn().mockReturnValue({ where: mockWhere });
			const mockSelect = vi.fn().mockReturnValue({ from: mockFrom });
			const mockSumFrom = vi.fn().mockResolvedValue([{ size: 2097152 }]);
			const mockSum = vi.fn().mockReturnValue({ from: mockSumFrom });

			const mockKnex = Object.assign(vi.fn(), { raw: mockRaw, select: mockSelect, sum: mockSum }) as unknown as Knex;
			const helper = new SchemaHelperMySQL(mockKnex);

			const result = await helper.getDatabaseSize();

			expect(result).toBe(2097152);
			expect(mockRaw).toHaveBeenNthCalledWith(1, 'data_length + index_length AS size');
			expect(mockRaw).toHaveBeenNthCalledWith(2, 'DATABASE()');
			expect(mockSum).toHaveBeenCalledWith('size AS size');
			expect(mockSelect).toHaveBeenCalledWith(rawExpression);
			expect(mockFrom).toHaveBeenCalledWith('information_schema.TABLES');
			expect(mockWhere).toHaveBeenCalledWith('table_schema', '=', rawDatabase);
		});

		test('returns null when size is falsy', async () => {
			const mockAs = vi.fn().mockReturnThis();
			const mockWhere = vi.fn().mockReturnValue({ as: mockAs });
			const mockInnerFrom = vi.fn().mockReturnValue({ where: mockWhere });
			const mockSelect = vi.fn().mockReturnValue({ from: mockInnerFrom });
			const mockSumFrom = vi.fn().mockResolvedValue([{ size: null }]);
			const mockSum = vi.fn().mockReturnValue({ from: mockSumFrom });

			const mockKnex = Object.assign(vi.fn(), { raw: vi.fn(), select: mockSelect, sum: mockSum }) as unknown as Knex;
			const helper = new SchemaHelperMySQL(mockKnex);

			const result = await helper.getDatabaseSize();

			expect(result).toBeNull();
		});

		test('returns null on query error', async () => {
			const mockSum = vi.fn().mockReturnValue({
				from: vi.fn().mockRejectedValue(new Error('Permission denied')),
			});

			const mockKnex = Object.assign(vi.fn(), { raw: vi.fn(), sum: mockSum }) as unknown as Knex;
			const helper = new SchemaHelperMySQL(mockKnex);

			const result = await helper.getDatabaseSize();

			expect(result).toBeNull();
		});
	});

	describe('createIndex', () => {
		test('creates a standard index without options', async () => {
			const { helper, mockRaw } = createHelper();
			await helper.createIndex('users', 'email');

			expect(mockRaw).toHaveBeenCalledWith('CREATE INDEX ?? ON ?? (??)', ['users_email_index', 'users', 'email']);
		});

		test('creates a unique index when unique option is true', async () => {
			const { helper, mockRaw } = createHelper();
			await helper.createIndex('users', 'email', { unique: true });

			expect(mockRaw).toHaveBeenCalledWith('CREATE UNIQUE INDEX ?? ON ?? (??)', [
				'users_email_unique',
				'users',
				'email',
			]);
		});

		test('creates a standard index when unique option is false', async () => {
			const { helper, mockRaw } = createHelper();
			await helper.createIndex('products', 'sku', { unique: false });

			expect(mockRaw).toHaveBeenCalledWith('CREATE INDEX ?? ON ?? (??)', ['products_sku_index', 'products', 'sku']);
		});

		test('attempts concurrent index creation with ALGORITHM=INPLACE LOCK=NONE', async () => {
			const { helper, mockRaw } = createHelper();
			await helper.createIndex('orders', 'status', { attemptConcurrentIndex: true });

			expect(mockRaw).toHaveBeenCalledWith('CREATE INDEX ?? ON ?? (??) ALGORITHM=INPLACE LOCK=NONE', [
				'orders_status_index',
				'orders',
				'status',
			]);
		});

		test('attempts concurrent unique index with ALGORITHM=INPLACE LOCK=NONE', async () => {
			const { helper, mockRaw } = createHelper();
			await helper.createIndex('users', 'username', { attemptConcurrentIndex: true, unique: true });

			expect(mockRaw).toHaveBeenCalledWith('CREATE UNIQUE INDEX ?? ON ?? (??) ALGORITHM=INPLACE LOCK=NONE', [
				'users_username_unique',
				'users',
				'username',
			]);
		});

		test('falls back to blocking index on concurrent index failure', async () => {
			let callCount = 0;
			const blockingQueryMock = {};

			const mockRaw = vi.fn().mockImplementation(() => {
				callCount++;

				if (callCount === 1) {
					return blockingQueryMock;
				} else if (callCount === 2) {
					return {
						catch: (cb: (err: Error) => any) => {
							return cb(new Error('Concurrent index not supported'));
						},
					};
				}

				return {};
			});

			const mockKnex = { raw: mockRaw } as unknown as Knex;
			const helper = new SchemaHelperMySQL(mockKnex);

			await helper.createIndex('posts', 'author_id', { attemptConcurrentIndex: true, unique: false });

			expect(mockRaw).toHaveBeenNthCalledWith(1, 'CREATE INDEX ?? ON ?? (??)', [
				'posts_author_id_index',
				'posts',
				'author_id',
			]);

			expect(mockRaw).toHaveBeenNthCalledWith(2, 'CREATE INDEX ?? ON ?? (??) ALGORITHM=INPLACE LOCK=NONE', [
				'posts_author_id_index',
				'posts',
				'author_id',
			]);
		});

		test('handles empty options object', async () => {
			const { helper, mockRaw } = createHelper();
			await helper.createIndex('categories', 'name', {});

			expect(mockRaw).toHaveBeenCalledWith('CREATE INDEX ?? ON ?? (??)', [
				'categories_name_index',
				'categories',
				'name',
			]);
		});

		test('works with different collection and field names', async () => {
			const { helper, mockRaw } = createHelper();
			await helper.createIndex('my_custom_table', 'my_custom_column');

			expect(mockRaw).toHaveBeenCalledWith('CREATE INDEX ?? ON ?? (??)', [
				'my_custom_table_my_custom_column_index',
				'my_custom_table',
				'my_custom_column',
			]);
		});
	});

	describe('parseCollectionName', () => {
		test('should return collection name in lowercase if lower_case_table_names === 1', async () => {
			vi.resetModules();
			const { SchemaHelperMySQL } = await import('./mysql.js');
			const mockRaw = vi.fn().mockResolvedValue([[{ lctn: 1 }]]);
			const mockKnex = { raw: mockRaw } as unknown as Knex;
			const helper = new SchemaHelperMySQL(mockKnex);
			const result = await helper.parseCollectionName('MyCollection');

			expect(result).toBe('mycollection');
			expect(mockRaw).toHaveBeenCalledWith('SELECT @@lower_case_table_names AS lctn');
		});

		test('should return original collection name if lower_case_table_names !== 1', async () => {
			vi.resetModules();
			const { SchemaHelperMySQL } = await import('./mysql.js');
			const mockRaw = vi.fn().mockResolvedValue([[{ lctn: 2 }]]);
			const mockKnex = { raw: mockRaw } as unknown as Knex;
			const helper = new SchemaHelperMySQL(mockKnex);
			const result = await helper.parseCollectionName('MyCollection');

			expect(result).toBe('MyCollection');
			expect(mockRaw).toHaveBeenCalledWith('SELECT @@lower_case_table_names AS lctn');
		});
	});
});
