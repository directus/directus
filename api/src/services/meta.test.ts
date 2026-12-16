import { ForbiddenError, InvalidQueryError } from '@directus/errors';
import { SchemaBuilder } from '@directus/schema-builder';
import type { Accountability, Query } from '@directus/types';
import { knex } from 'knex';
import { MockClient } from 'knex-mock-client';
import { afterAll, beforeAll, beforeEach, describe, expect, type MockedFunction, test, vi } from 'vitest';
import type { SystemQuery } from '../database/build-ast/build-ast.js';
import type { Rules } from '../permissions/modules/fetch-rules/fetch-rules.js';
import { createDefaultAccountability } from '../permissions/utils/create-default-accountability.js';
import { schema as readSchema, rulesFrom } from '../test-utils/build-ast.js';
import { createReadDatabase } from '../test-utils/read-database.js';
import { MetaService } from './meta.js';

const current = vi.hoisted(() => ({ rules: null as Rules<'read'> | null, denied: false }));

vi.mock('../permissions/modules/fetch-rules/fetch-rules.js', () => ({ fetchRules: async () => current.rules }));

vi.mock('../permissions/modules/validate-access/validate-access.js', async () => {
	const { ForbiddenError } = await import('@directus/errors');

	return {
		validateAccess: async () => {
			if (current.denied) throw new ForbiddenError();
		},
	};
});

describe('MetaService', () => {
	let db: MockedFunction<knex.Knex<any, unknown[]>>;

	const mockSchema = new SchemaBuilder()
		.collection('test_collection', (c) => {
			c.field('id').id();
		})
		.build();

	beforeEach(() => {
		vi.clearAllMocks();

		db = vi.mocked(knex.default({ client: MockClient }));
	});

	describe('getMetaForQuery', () => {
		let service: MetaService;

		const mockAccountability = createDefaultAccountability({
			admin: false,
		});

		beforeEach(() => {
			vi.clearAllMocks();

			service = new MetaService({
				knex: db,
				accountability: mockAccountability,
				schema: mockSchema,
			});
		});

		describe('should return undefined when query is falsy', async () => {
			test.each([null, undefined])('%s', async () => {
				const result = await service.getMetaForQuery('test_collection', null);
				expect(result).toBeUndefined();
			});
		});

		test('should return undefined when query.meta is falsy', async () => {
			const query = { filter: { status: 'published' } };
			const result = await service.getMetaForQuery('test_collection', query);
			expect(result).toBeUndefined();
		});

		test('should handle total_count meta value', async () => {
			vi.spyOn(service, 'totalCount').mockResolvedValue(100);

			const query = { meta: ['total_count'] };
			const result = await service.getMetaForQuery('test_collection', query);

			expect(service.totalCount).toHaveBeenCalledWith('test_collection');
			expect(result).toEqual({ total_count: 100 });
		});

		test('should handle filter_count meta value', async () => {
			vi.spyOn(service, 'filterCount').mockResolvedValue(50);

			const query = { meta: ['filter_count'], filter: { status: 'published' } };
			const result = await service.getMetaForQuery('test_collection', query);

			expect(service.filterCount).toHaveBeenCalledWith('test_collection', query, null);
			expect(result).toEqual({ filter_count: 50 });
		});

		test('should handle multiple meta values', async () => {
			vi.spyOn(service, 'totalCount').mockResolvedValue(100);
			vi.spyOn(service, 'filterCount').mockResolvedValue(50);

			const query = { meta: ['total_count', 'filter_count'] };
			const result = await service.getMetaForQuery('test_collection', query);

			expect(result).toEqual({
				total_count: 100,
				filter_count: 50,
			});
		});

		test('should handle unknown meta values as undefined', async () => {
			const query = { meta: ['unknown_meta'] };
			const result = await service.getMetaForQuery('test_collection', query);

			expect(result).toEqual({ unknown_meta: undefined });
		});

		test('should handle mixed known and unknown meta values', async () => {
			vi.spyOn(service, 'totalCount').mockResolvedValue(100);

			const query = { meta: ['total_count', 'unknown_meta'] };
			const result = await service.getMetaForQuery('test_collection', query);

			expect(result).toEqual({
				total_count: 100,
				unknown_meta: undefined,
			});
		});
	});

	describe('totalCount', () => {
		let service: MetaService;

		const mockAccountability = createDefaultAccountability({
			admin: false,
		});

		beforeEach(() => {
			vi.clearAllMocks();

			service = new MetaService({
				knex: db,
				accountability: mockAccountability,
				schema: mockSchema,
			});
		});

		test('should call filterCount with empty query', async () => {
			vi.spyOn(service, 'filterCount').mockResolvedValue(150);

			const result = await service.totalCount('test_collection');

			expect(service.filterCount).toHaveBeenCalledWith('test_collection', {});
			expect(result).toBe(150);
		});
	});

	describe('filterCount', () => {
		const nonAdmin = createDefaultAccountability({ admin: false });
		const admin = createDefaultAccountability({ admin: true });
		const published = { status: { _eq: 'published' } };

		const foldersSchema = new SchemaBuilder()
			.collection('directus_folders', (c) => {
				c.field('id').id();
				c.field('name').string();
				c.field('type').string();
			})
			.build();

		let articlesDb: knex.Knex;
		let foldersDb: knex.Knex;

		beforeAll(async () => {
			articlesDb = await createReadDatabase({
				articles: [
					{ id: 1, title: 'a', status: 'published' },
					{ id: 2, title: 'b', status: 'draft' },
				],
				comments: [
					{ id: 1, text: 'x', article: 1 },
					{ id: 2, text: 'x', article: 1 },
				],
			});

			foldersDb = knex.default({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });

			await foldersDb.schema.createTable('directus_folders', (table) => {
				table.integer('id').primary();
				table.string('name');
				table.string('type');
			});

			await foldersDb('directus_folders').insert([
				{ id: 1, name: 'Images', type: 'files' },
				{ id: 2, name: 'Automations', type: 'flows' },
			]);
		});

		afterAll(async () => {
			await articlesDb.destroy();
			await foldersDb.destroy();
		});

		beforeEach(() => {
			current.denied = false;
			current.rules = null;
		});

		const countArticles = (
			query: Query,
			accountability: Accountability | null = admin,
			systemQuery: SystemQuery | null = null,
		) =>
			new MetaService({ knex: articlesDb, accountability, schema: readSchema }).filterCount(
				'articles',
				query,
				systemQuery,
			);

		const countFolders = (query: Query, accountability: Accountability | null) =>
			new MetaService({ knex: foldersDb, accountability, schema: foldersSchema }).filterCount(
				'directus_folders',
				query,
			);

		test('should count every item for admins and without accountability', async () => {
			expect(await countArticles({})).toBe(2);
			expect(await countArticles({}, null)).toBe(2);
		});

		test('should count the items the filter matches', async () => {
			expect(await countArticles({ filter: published })).toBe(1);
		});

		test('should count the items the search matches', async () => {
			expect(await countArticles({ search: 'draft' })).toBe(1);
		});

		test('should count only the items the rules allow', async () => {
			current.rules = rulesFrom([{ collection: 'articles', permissions: published }]);

			expect(await countArticles({}, nonAdmin)).toBe(1);
		});

		test('should count an item once when a join repeats it', async () => {
			expect(await countArticles({ filter: { comments: { text: { _eq: 'x' } } } })).toBe(1);
		});

		test('should fail a filter path through a field that is not a relation', async () => {
			await expect(countArticles({ filter: { title: { foo: { _eq: 1 } } } } as Query)).rejects.toThrow(
				InvalidQueryError,
			);
		});

		test('should fail a filter on a field the rules do not allow', async () => {
			current.rules = rulesFrom([{ collection: 'articles', fields: ['id'] }]);

			await expect(countArticles({ filter: published }, nonAdmin)).rejects.toThrow(ForbiddenError);
		});

		test("should apply the system query's filter without checking field access", async () => {
			current.rules = rulesFrom([{ collection: 'articles', fields: ['id'] }]);

			expect(await countArticles({}, nonAdmin, { filter: published })).toBe(1);
		});

		test('should fail when the collection is not readable', async () => {
			current.denied = true;

			await expect(countArticles({}, nonAdmin)).rejects.toThrow(ForbiddenError);
		});

		describe('flows folder scoping', () => {
			test('should hide flows folders from a non-admin folder count', async () => {
				current.rules = rulesFrom([{ collection: 'directus_folders' }]);

				expect(await countFolders({}, nonAdmin)).toBe(1);
			});

			test("should keep the caller's folder filter alongside the scoping", async () => {
				current.rules = rulesFrom([{ collection: 'directus_folders' }]);

				expect(await countFolders({ filter: { name: { _eq: 'Automations' } } }, nonAdmin)).toBe(0);
			});

			test('should scope the count for a user who cannot read the type field', async () => {
				current.rules = rulesFrom([{ collection: 'directus_folders', fields: ['id', 'name'] }]);

				expect(await countFolders({}, nonAdmin)).toBe(1);
			});

			test('should leave the admin folder count unscoped', async () => {
				expect(await countFolders({}, admin)).toBe(2);
			});
		});
	});
});
