import knex from 'knex';
import { MockClient } from 'knex-mock-client';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { FnHelperSQLite } from './sqlite.js';

describe('FnHelperSQLite', () => {
	let db: ReturnType<typeof knex>;

	beforeAll(() => {
		db = vi.mocked(knex.default({ client: MockClient }));
	});

	describe('json()', () => {
		test('extracts the path from the column', () => {
			const helper = new FnHelperSQLite(db);

			const result = helper.json('items', 'data', { type: 'json', dbType: 'json', jsonPath: '.color' });

			expect(result.toSQL().bindings).toContain('$.color');
		});

		test('throws when the field is not a JSON field', () => {
			const helper = new FnHelperSQLite(db);

			expect(() =>
				helper.json('items', 'title', {
					type: 'string',
					jsonPath: '.color',
					dbType: 'varchar',
				}),
			).toThrow('is not a JSON field');
		});

		test('throws when jsonPath is absent', () => {
			const helper = new FnHelperSQLite(db);

			expect(() =>
				helper.json('items', 'data', {
					type: 'json',
					jsonPath: undefined,
					dbType: 'json',
				}),
			).toThrow('is not a JSON field');
		});
	});
});
