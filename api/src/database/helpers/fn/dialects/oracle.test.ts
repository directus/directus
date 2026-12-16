import knex from 'knex';
import { MockClient } from 'knex-mock-client';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { FnHelperOracle } from './oracle.js';

describe('FnHelperOracle', () => {
	let db: ReturnType<typeof knex>;

	beforeAll(() => {
		db = vi.mocked(knex.default({ client: MockClient }));
	});

	describe('json()', () => {
		test('jsonReturnType numeric uses RETURNING NUMBER clause', () => {
			const helper = new FnHelperOracle(db);

			const result = helper.json('items', 'data', {
				type: 'json',
				jsonPath: '.price',
				jsonReturnType: 'numeric' as const,
				dbType: 'json',
			});

			const { sql } = result.toSQL();
			expect(sql).toContain("'$.price' RETURNING NUMBER");
		});

		test('default (no jsonReturnType) uses COALESCE(JSON_VALUE, JSON_QUERY)', () => {
			const helper = new FnHelperOracle(db);

			const result = helper.json('items', 'data', {
				type: 'json',
				jsonPath: '.name',
				dbType: 'json',
			});

			const { sql } = result.toSQL();
			expect(sql).toMatch(/COALESCE\(JSON_VALUE/i);
			expect(sql).toMatch(/JSON_QUERY/i);
		});

		test('throws when the field is not a JSON field', () => {
			const helper = new FnHelperOracle(db);

			expect(() =>
				helper.json('items', 'title', {
					type: 'string',
					jsonPath: '.color',
					dbType: 'varchar',
				}),
			).toThrow('is not a JSON field');
		});

		test('throws when jsonPath is absent', () => {
			const helper = new FnHelperOracle(db);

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
