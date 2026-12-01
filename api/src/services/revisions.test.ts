import { SchemaBuilder } from '@directus/schema-builder';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { getService } from '../utils/get-service.js';
import { ItemsService } from './items.js';
import { RevisionsService } from './revisions.js';

vi.mock('../../src/database/index', () => ({
	default: vi.fn(),
	getDatabaseClient: vi.fn().mockReturnValue('postgres'),
}));

vi.mock('../utils/get-service.js', () => ({
	getService: vi.fn(),
}));

const schema = new SchemaBuilder()
	.collection('directus_users', (c) => {
		c.field('id').id();
		c.field('first_name').string();

		c.field('password')
			.hash()
			.options({ special: ['hash', 'conceal'] });

		c.field('tfa_secret')
			.string()
			.options({ special: ['conceal'] });
	})
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();

		c.field('api_key')
			.hash()
			.options({ special: ['hash'] });

		c.field('secret')
			.string()
			.options({ special: ['encrypt'] });
	})
	.build();

afterEach(() => {
	vi.restoreAllMocks();
});

describe('RevisionsService.revert', () => {
	test.each([
		{ password: '**********', tfa_secret: '**********' },
		{ password: '**********', tfa_secret: null },
		{ password: null, tfa_secret: null },
	])('should route the write through getService and omit concealed fields %o', async (concealed) => {
		const updateOne = vi.fn();
		const readOne = vi.fn().mockResolvedValue({});
		vi.mocked(getService).mockReturnValue({ updateOne, readOne } as any);

		vi.spyOn(ItemsService.prototype, 'readOne').mockResolvedValue({
			collection: 'directus_users',
			item: '1',
			data: { first_name: 'Original', ...concealed },
		});

		const service = new RevisionsService({ knex: {} as any, schema, accountability: null });

		await service.revert(1);

		expect(getService).toHaveBeenCalledWith('directus_users', expect.objectContaining({ schema }), {
			allowGenericSystemCollections: true,
		});

		expect(updateOne).toHaveBeenCalledWith('1', { first_name: 'Original' });
	});

	test('should omit hashed and encrypted fields', async () => {
		const updateOne = vi.fn();
		const readOne = vi.fn().mockResolvedValue({});
		vi.mocked(getService).mockReturnValue({ updateOne, readOne } as any);

		vi.spyOn(ItemsService.prototype, 'readOne').mockResolvedValue({
			collection: 'articles',
			item: '1',
			data: { title: 'Original', api_key: '$argon2id$v=19$...', secret: '**********' },
		});

		const service = new RevisionsService({ knex: {} as any, schema, accountability: null });

		await service.revert(1);

		expect(updateOne).toHaveBeenCalledWith('1', { title: 'Original' });
	});

	test('should keep values of fields that are not concealed', async () => {
		const updateOne = vi.fn();
		const readOne = vi.fn().mockResolvedValue({});
		vi.mocked(getService).mockReturnValue({ updateOne, readOne } as any);

		vi.spyOn(ItemsService.prototype, 'readOne').mockResolvedValue({
			collection: 'articles',
			item: '1',
			data: { title: '**********' },
		});

		const service = new RevisionsService({ knex: {} as any, schema, accountability: null });

		await service.revert(1);

		expect(updateOne).toHaveBeenCalledWith('1', { title: '**********' });
	});

	test('should only update fields that differ from the current item', async () => {
		const updateOne = vi.fn();
		const readOne = vi.fn().mockResolvedValue({ id: '1', first_name: 'Same', tags: ['a', 'b'], status: 'draft' });
		vi.mocked(getService).mockReturnValue({ updateOne, readOne } as any);

		vi.spyOn(ItemsService.prototype, 'readOne').mockResolvedValue({
			collection: 'articles',
			item: '1',
			data: { id: '1', first_name: 'Same', tags: ['a', 'b'], status: 'published' },
		});

		const service = new RevisionsService({ knex: {} as any, schema, accountability: null });

		await service.revert(1);

		expect(readOne).toHaveBeenCalledWith('1');
		expect(updateOne).toHaveBeenCalledWith('1', { status: 'published' });
	});

	test('should send fields missing from the current item', async () => {
		const updateOne = vi.fn();
		const readOne = vi.fn().mockResolvedValue({ id: '1' });
		vi.mocked(getService).mockReturnValue({ updateOne, readOne } as any);

		vi.spyOn(ItemsService.prototype, 'readOne').mockResolvedValue({
			collection: 'articles',
			item: '1',
			data: { id: '1', title: 'Hidden' },
		});

		const service = new RevisionsService({ knex: {} as any, schema, accountability: null });

		await service.revert(1);

		expect(updateOne).toHaveBeenCalledWith('1', { title: 'Hidden' });
	});

	test('should skip the update when nothing changed', async () => {
		const updateOne = vi.fn();
		const readOne = vi.fn().mockResolvedValue({ id: '1', title: 'Same' });
		vi.mocked(getService).mockReturnValue({ updateOne, readOne } as any);

		vi.spyOn(ItemsService.prototype, 'readOne').mockResolvedValue({
			collection: 'articles',
			item: '1',
			data: { id: '1', title: 'Same' },
		});

		const service = new RevisionsService({ knex: {} as any, schema, accountability: null });

		await service.revert(1);

		expect(updateOne).not.toHaveBeenCalled();
	});
});
