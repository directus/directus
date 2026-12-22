import type { SchemaOverview } from '@directus/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { buildAst } from '../database/build-ast/build-ast.js';
import { schema } from '../test-utils/build-ast.js';
import { createMockKnex, resetKnexMocks } from '../test-utils/knex.js';
import { ExportService, getHeadingsForCsvExport } from './export.js';

const uploadOne = vi.hoisted(() => vi.fn());

vi.mock('./files.js', () => ({
	FilesService: class {
		uploadOne = uploadOne;
	},
}));

vi.mock('../utils/get-service.js', () => ({
	getService: () => ({ readByQuery: vi.fn().mockResolvedValue([{ count: 0 }]) }),
}));

vi.mock('../utils/transaction.js', () => ({
	transaction: (_knex: unknown, callback: (trx: unknown) => unknown) => callback({}),
}));

vi.mock('@directus/utils/node', async (importOriginal) => ({
	...(await importOriginal<typeof import('@directus/utils/node')>()),
	createTmpFile: vi.fn().mockResolvedValue({ path: '/tmp/export', cleanup: vi.fn() }),
}));

vi.mock('node:fs', async (importOriginal) => ({
	...(await importOriginal<typeof import('node:fs')>()),
	createReadStream: vi.fn(),
}));

vi.mock('@directus/env', async () => {
	const { mockUseEnv } = await import('../test-utils/env.js');
	return mockUseEnv();
});

vi.mock('../database/index.js', () => ({
	default: vi.fn(),
	getDatabaseClient: vi.fn().mockReturnValue('postgres'),
}));

describe('getHeadingsForCsvExport', () => {
	test('should expand m2o fields, nested ones included, and keep o2m and a2o fields whole', () => {
		const node = buildAst(
			{
				collection: 'comments',
				query: {
					fields: ['id', 'article.title', 'article.author.name', 'article.comments.text', 'article.item:pages.title'],
				},
			},
			{ schema, rules: null },
		);

		expect(getHeadingsForCsvExport(node)).toEqual([
			'id',
			'article.title',
			'article.author.name',
			'article.comments',
			'article.item',
		]);
	});

	test('should head function fields and aliases with their keys in the result', () => {
		const node = buildAst(
			{
				collection: 'articles',
				query: { fields: ['id', 'headline', 'year(published_on)'], alias: { headline: 'title' } },
			},
			{ schema, rules: null },
		);

		expect(getHeadingsForCsvExport(node)).toEqual(['id', 'headline', 'published_on_year']);
	});
});

describe('exportToFile folder', () => {
	const { db, tracker, mockSchemaBuilder } = createMockKnex();

	const schema = { collections: { articles: { primary: 'id' } } } as unknown as SchemaOverview;

	beforeEach(() => {
		resetKnexMocks(tracker, mockSchemaBuilder);
		uploadOne.mockReset();
	});

	test('uses the default exports folder when no folder is specified', async () => {
		tracker.on.select('directus_settings').response([{ default_exports_folder: 'exports-folder' }]);

		await new ExportService({ knex: db, schema, accountability: null }).exportToFile('articles', {}, 'csv');

		expect(uploadOne).toHaveBeenCalledWith(undefined, expect.objectContaining({ folder: 'exports-folder' }));
	});

	test('leaves the folder unset when there is no default exports folder', async () => {
		tracker.on.select('directus_settings').response([{ default_exports_folder: null }]);

		await new ExportService({ knex: db, schema, accountability: null }).exportToFile('articles', {}, 'csv');

		expect(uploadOne.mock.calls[0]![1]).not.toHaveProperty('folder');
	});

	test('keeps an explicitly specified folder, including the root', async () => {
		tracker.on.select('directus_settings').response([{ default_exports_folder: 'exports-folder' }]);

		await new ExportService({ knex: db, schema, accountability: null }).exportToFile('articles', {}, 'csv', {
			file: { folder: null },
		});

		expect(uploadOne).toHaveBeenCalledWith(undefined, expect.objectContaining({ folder: null }));
		expect(tracker.history.select).toHaveLength(0);
	});
});
