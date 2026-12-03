import { ForbiddenError } from '@directus/errors';
import { describe, expect, test, vi } from 'vitest';
import { ItemsService, UsersService } from '../services/index.js';
import { getService } from './get-service.js';

vi.mock('../services/index.js', () => {
	const ItemsService = vi.fn();
	const UsersService = vi.fn();
	return { ItemsService, UsersService };
});

const opts = { schema: {} } as any;

describe('getService', () => {
	test('should return the dedicated service for supported system collections', () => {
		expect(getService('directus_users', opts)).toBeInstanceOf(UsersService);
	});

	test('should return ItemsService for user collections', () => {
		expect(getService('articles', opts)).toBeInstanceOf(ItemsService);
		expect(ItemsService).toHaveBeenCalledWith('articles', opts);
	});

	test('should throw for system collections without a dedicated service by default', () => {
		expect(() => getService('directus_fields', opts)).toThrowError(ForbiddenError);
	});

	test('should fall back to ItemsService for system collections when allowed', () => {
		expect(getService('directus_fields', opts, { allowGenericSystemCollections: true })).toBeInstanceOf(ItemsService);
		expect(ItemsService).toHaveBeenCalledWith('directus_fields', opts);
	});
});
