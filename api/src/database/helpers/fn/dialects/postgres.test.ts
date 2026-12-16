import knex from 'knex';
import { MockClient } from 'knex-mock-client';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { FnHelperPostgres } from './postgres.js';

describe('FnHelperPostgres', () => {
	let db: ReturnType<typeof knex>;

	beforeAll(() => {
		db = vi.mocked(knex.default({ client: MockClient }));
	});

	describe('json()', () => {
		test('uses ::json cast for json dbType', () => {
			const helper = new FnHelperPostgres(db);

			const result = helper.json('items', 'data', {
				type: 'json',
				jsonPath: '.color',
				dbType: 'json',
			});

			const { sql } = result.toSQL();
			expect(sql).toContain('::json');
			expect(sql).not.toContain('::jsonb');
		});

		test('uses ::jsonb cast for jsonb dbType', () => {
			const helper = new FnHelperPostgres(db);

			const result = helper.json('items', 'data', {
				type: 'json',
				jsonPath: '.color',
				dbType: 'jsonb',
			});

			const { sql } = result.toSQL();
			expect(sql).toContain('::jsonb');
		});

		test('jsonReturnType numeric wraps expression with ::numeric', () => {
			const helper = new FnHelperPostgres(db);

			const result = helper.json('items', 'data', {
				type: 'json',
				jsonPath: '.price',
				jsonReturnType: 'numeric' as const,
				dbType: 'jsonb',
			});

			const { sql } = result.toSQL();
			expect(sql).toContain('::numeric');
			expect(sql).toContain('::jsonb');
		});

		test('throws when the field is not a JSON field', () => {
			const helper = new FnHelperPostgres(db);

			expect(() =>
				helper.json('items', 'title', {
					type: 'string',
					jsonPath: '.color',
					dbType: 'varchar',
				}),
			).toThrow('is not a JSON field');
		});

		test('throws when jsonPath is absent', () => {
			const helper = new FnHelperPostgres(db);

			expect(() =>
				helper.json('items', 'data', {
					type: 'json',
					jsonPath: undefined,
					dbType: 'jsonb',
				}),
			).toThrow('is not a JSON field');
		});
	});

	describe('count()', () => {
		test('uses jsonb_array_length for a jsonb column', () => {
			const helper = new FnHelperPostgres(db);

			const result = helper.count('t', 'data', { type: 'json', dbType: 'jsonb', jsonPath: undefined });

			expect(result.toSQL().sql).toBe('jsonb_array_length("t"."data")');
		});

		test('uses json_array_length for a json column', () => {
			const helper = new FnHelperPostgres(db);

			const result = helper.count('t', 'data', { type: 'json', dbType: 'json', jsonPath: undefined });

			expect(result.toSQL().sql).toBe('json_array_length("t"."data")');
		});

		test('throws for a field that is not json', () => {
			const helper = new FnHelperPostgres(db);

			expect(() => helper.count('t', 'title', { type: 'string', dbType: 'varchar', jsonPath: undefined })).toThrow(
				"Couldn't extract type from t.title",
			);
		});
	});
});
