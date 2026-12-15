import type { Knex } from 'knex';
import { describe, expect, test, vi } from 'vitest';
import { SchemaHelperOracle } from './oracle.js';

vi.mock('../../index.js', () => ({
	getDatabaseClient: vi.fn(),
}));

describe('SchemaHelperOracle', () => {
	function createHelper() {
		const mockKnex = { raw: vi.fn() } as unknown as Knex;
		const helper = new SchemaHelperOracle(mockKnex);
		return { helper, mockKnex };
	}

	describe('getVersion', () => {
		function helperReturning(version: unknown) {
			const mockKnex = { raw: vi.fn().mockResolvedValue([{ version }]) } as unknown as Knex;
			return new SchemaHelperOracle(mockKnex);
		}

		test('reads the full version from product_component_version', async () => {
			const mockRaw = vi.fn().mockResolvedValue([]);
			const helper = new SchemaHelperOracle({ raw: mockRaw } as unknown as Knex);

			await helper.getVersion();

			expect(mockRaw).toHaveBeenCalledWith(
				`select version_full as "version" from product_component_version where product like 'Oracle%'`,
			);
		});

		// Version strings as the server returns them
		test.each([
			['23.26.4.0.0', { version: '23.26', vendor: null }],
			['23.5.0.24.07', { version: '23.5', vendor: null }],
			['19.21.0.0.0', { version: '19.21', vendor: null }],
		])('reduces %s to its major and minor version', async (raw, expected) => {
			await expect(helperReturning(raw).getVersion()).resolves.toStrictEqual(expected);
		});

		test('returns null when the version can not be read', async () => {
			await expect(helperReturning(undefined).getVersion()).resolves.toBeNull();
		});

		test('returns null on query error', async () => {
			const mockRaw = vi.fn().mockRejectedValue(new Error('ORA-00904: "VERSION_FULL": invalid identifier'));
			const helper = new SchemaHelperOracle({ raw: mockRaw } as unknown as Knex);

			await expect(helper.getVersion()).resolves.toBeNull();
		});
	});

	describe('getDatabaseSize', () => {
		test('returns the size of the connected user schema in bytes', async () => {
			const mockRaw = vi.fn().mockResolvedValue([{ size: 536870912 }]);
			const helper = new SchemaHelperOracle({ raw: mockRaw } as unknown as Knex);

			const result = await helper.getDatabaseSize();

			expect(result).toBe(536870912);
			expect(mockRaw).toHaveBeenCalledWith('select sum(bytes) as "size" from user_segments');
		});

		test('returns null when the schema has no segments', async () => {
			const mockRaw = vi.fn().mockResolvedValue([{ size: null }]);
			const helper = new SchemaHelperOracle({ raw: mockRaw } as unknown as Knex);

			await expect(helper.getDatabaseSize()).resolves.toBeNull();
		});

		test('returns null on query error', async () => {
			const mockRaw = vi.fn().mockRejectedValue(new Error('Connection failed'));
			const helper = new SchemaHelperOracle({ raw: mockRaw } as unknown as Knex);

			await expect(helper.getDatabaseSize()).resolves.toBeNull();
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

		test('creates an online index when attemptConcurrentIndex is true', async () => {
			const { helper, mockKnex } = createHelper();
			await helper.createIndex('orders', 'status', { attemptConcurrentIndex: true });

			expect(mockKnex.raw).toHaveBeenCalledWith('CREATE INDEX ?? ON ?? (??) ONLINE', [
				'orders_status_index',
				'orders',
				'status',
			]);
		});

		test('creates an online unique index when both options are true', async () => {
			const { helper, mockKnex } = createHelper();
			await helper.createIndex('users', 'username', { attemptConcurrentIndex: true, unique: true });

			expect(mockKnex.raw).toHaveBeenCalledWith('CREATE UNIQUE INDEX ?? ON ?? (??) ONLINE', [
				'users_username_unique',
				'users',
				'username',
			]);
		});

		test('creates an online standard index when attemptConcurrentIndex is true and unique is false', async () => {
			const { helper, mockKnex } = createHelper();
			await helper.createIndex('posts', 'author_id', { attemptConcurrentIndex: true, unique: false });

			expect(mockKnex.raw).toHaveBeenCalledWith('CREATE INDEX ?? ON ?? (??) ONLINE', [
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
