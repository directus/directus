import knex from 'knex';
import { MockClient } from 'knex-mock-client';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { FnHelperMySQL } from './mysql.js';

describe('FnHelperMySQL', () => {
	let db: ReturnType<typeof knex>;

	beforeAll(() => {
		db = vi.mocked(knex.default({ client: MockClient }));
	});

	describe('json()', () => {
		test('jsonReturnType numeric uses JSON_EXTRACT without JSON_UNQUOTE', () => {
			// JSON_EXTRACT preserves the native numeric type from the JSON document.
			// JSON_UNQUOTE would coerce it to a string, breaking numeric comparisons.
			const helper = new FnHelperMySQL(db);

			const result = helper.json('items', 'data', {
				type: 'json',
				jsonPath: '.price',
				jsonReturnType: 'numeric' as const,
				dbType: 'json',
			});

			const { sql } = result.toSQL();
			expect(sql).toMatch(/JSON_EXTRACT/i);
			expect(sql).not.toMatch(/JSON_UNQUOTE/i);
		});

		test('default (no jsonReturnType) wraps with JSON_UNQUOTE(JSON_EXTRACT(...))', () => {
			const helper = new FnHelperMySQL(db);

			const result = helper.json('items', 'data', {
				type: 'json',
				jsonPath: '.name',
				dbType: 'json',
			});

			const { sql } = result.toSQL();
			expect(sql).toMatch(/JSON_UNQUOTE\(JSON_EXTRACT/i);
		});

		test('throws when the field is not a JSON field', () => {
			const helper = new FnHelperMySQL(db);

			expect(() =>
				helper.json('items', 'title', {
					type: 'string',
					jsonPath: '.color',
					dbType: 'varchar',
				}),
			).toThrow('is not a JSON field');
		});

		test('throws when jsonPath is absent', () => {
			const helper = new FnHelperMySQL(db);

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
