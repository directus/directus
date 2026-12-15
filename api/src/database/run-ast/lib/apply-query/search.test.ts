import { SchemaBuilder } from '@directus/schema-builder';
import type { SchemaOverview } from '@directus/types';
import knex from 'knex';
import { describe, expect, test, vi } from 'vitest';
import { toAccess } from '../../../../__utils__/access.js';
import { Client_SQLite3 } from './mock.js';
import { applySearch } from './search.js';

const schema = new SchemaBuilder()
	.collection('test', (c) => {
		c.field('id').uuid().primary();
		c.field('text').text();
		c.field('string').string();
		c.field('float').float();
		c.field('integer').integer();

		c.field('secret')
			.string()
			.options({
				special: ['conceal'],
			});
	})
	.build();

const access = toAccess([
	{ collection: 'test', fields: ['text', 'float', 'integer', 'id'], permissions: { text: {} } },
]);

for (const number of ['0x56071c902718e681e274DB0AaC9B4Ed2d027924d', '0b11111', '0.42e3', 'Infinity', '42.000']) {
	test(`Prevent ${number} from being cast to number`, async () => {
		const db = vi.mocked(knex.default({ client: Client_SQLite3 }));
		const queryBuilder = db.queryBuilder();

		applySearch(db as any, schema, queryBuilder, number, 'test', {}, access.read);

		const rawQuery = queryBuilder.toSQL();

		expect(rawQuery.sql).toEqual(`select * where ((LOWER("test"."text") LIKE ?))`);
		expect(rawQuery.bindings).toEqual([`%${number.toLowerCase()}%`]);
	});
}

for (const number of ['1234', '-128', '12.34']) {
	test(`Casting number ${number}`, async () => {
		const db = vi.mocked(knex.default({ client: Client_SQLite3 }));
		const queryBuilder = db.queryBuilder();

		applySearch(db as any, schema, queryBuilder, number, 'test', {}, access.read);

		const rawQuery = queryBuilder.toSQL();

		expect(rawQuery.sql).toEqual(
			`select * where ((LOWER("test"."text") LIKE ?) or ("test"."float" = ?) or ("test"."integer" = ?))`,
		);

		expect(rawQuery.bindings).toEqual([`%${number.toLowerCase()}%`, Number(number), Number(number)]);
	});
}

test(`Query is falsy if no other clause is added`, async () => {
	const db = vi.mocked(knex.default({ client: Client_SQLite3 }));
	const queryBuilder = db.queryBuilder();

	const schema = new SchemaBuilder()
		.collection('test', (c) => {
			c.field('id').uuid().primary();
			c.field('string').string();
			c.field('float').float();
			c.field('integer').integer();
		})
		.build();

	applySearch(db as any, schema, queryBuilder, 'searchstring', 'test', {}, access.read);

	const rawQuery = queryBuilder.toSQL();

	expect(rawQuery.sql).toEqual(`select * where (1 = 0)`);
	expect(rawQuery.bindings).toEqual([]);
});

test(`Exclude non uuid searchable field(s) when searchQuery has valid uuid value`, async () => {
	const db = vi.mocked(knex.default({ client: Client_SQLite3 }));
	const queryBuilder = db.queryBuilder();

	applySearch(
		db as any,
		schema,
		queryBuilder,
		'4b9adc65-4ad8-4242-9144-fbfc58400d74',
		'test',
		{},
		toAccess([{ collection: 'test', fields: ['id', 'text'] }]).read,
	);

	const rawQuery = queryBuilder.toSQL();

	expect(rawQuery.sql).toEqual(`select * where (("test"."id" = ?) or (LOWER("test"."text") LIKE ?))`);
	expect(rawQuery.bindings).toEqual(['4b9adc65-4ad8-4242-9144-fbfc58400d74', '%4b9adc65-4ad8-4242-9144-fbfc58400d74%']);
});

test(`Remove forbidden field(s) from search`, async () => {
	const db = vi.mocked(knex.default({ client: Client_SQLite3 }));
	const queryBuilder = db.queryBuilder();

	applySearch(
		db as any,
		schema,
		queryBuilder,
		'directus',
		'test',
		{},
		toAccess([{ collection: 'test', fields: ['string'], permissions: { text: {} } }]).read,
	);

	const rawQuery = queryBuilder.toSQL();

	expect(rawQuery.sql).toEqual(`select * where ((LOWER("test"."string") LIKE ?))`);
	expect(rawQuery.bindings).toEqual(['%directus%']);
});

test(`Remove "conceal" field(s) from search irrespective of permissions`, async () => {
	const db = vi.mocked(knex.default({ client: Client_SQLite3 }));
	const queryBuilder = db.queryBuilder();

	applySearch(
		db as any,
		schema,
		queryBuilder,
		'directus',
		'test',
		{},
		toAccess([{ collection: 'test', fields: ['text', 'string', 'secret'], permissions: { text: {} } }]).read,
	);

	const rawQuery = queryBuilder.toSQL();

	expect(rawQuery.sql).toEqual(`select * where ((LOWER("test"."text") LIKE ?) or (LOWER("test"."string") LIKE ?))`);
	expect(rawQuery.bindings).toEqual(['%directus%', '%directus%']);
});

test(`Add all fields for * field rule`, async () => {
	const db = vi.mocked(knex.default({ client: Client_SQLite3 }));
	const queryBuilder = db.queryBuilder();

	applySearch(db as any, schema, queryBuilder, '1', 'test', {}, toAccess([{ collection: 'test', fields: ['*'] }]).read);

	const rawQuery = queryBuilder.toSQL();

	expect(rawQuery.sql).toEqual(
		`select * where (LOWER("test"."text") LIKE ? or LOWER("test"."string") LIKE ? or "test"."float" = ? or "test"."integer" = ?)`,
	);

	expect(rawQuery.bindings).toEqual(['%1%', '%1%', 1, 1]);
});

test(`Add all fields when * is present in field rule with permission rule present`, async () => {
	const db = vi.mocked(knex.default({ client: Client_SQLite3 }));
	const queryBuilder = db.queryBuilder();

	applySearch(
		db as any,
		schema,
		queryBuilder,
		'1',
		'test',
		{},
		toAccess([{ collection: 'test', fields: ['*', 'text'], permissions: { text: {} } }]).read,
	);

	const rawQuery = queryBuilder.toSQL();

	expect(rawQuery.sql).toEqual(
		`select * where (LOWER("test"."text") LIKE ? or LOWER("test"."string") LIKE ? or "test"."float" = ? or "test"."integer" = ?)`,
	);

	expect(rawQuery.bindings).toEqual(['%1%', '%1%', 1, 1]);
});

test(`All field(s) are searched for admin`, async () => {
	const db = vi.mocked(knex.default({ client: Client_SQLite3 }));
	const queryBuilder = db.queryBuilder();

	applySearch(db as any, schema, queryBuilder, '1', 'test', {}, null);

	const rawQuery = queryBuilder.toSQL();

	expect(rawQuery.sql).toEqual(
		`select * where (LOWER("test"."text") LIKE ? or LOWER("test"."string") LIKE ? or "test"."float" = ? or "test"."integer" = ?)`,
	);

	expect(rawQuery.bindings).toEqual(['%1%', '%1%', 1, 1]);
});

test(`Exclude fields marked as non-searchable`, async () => {
	const db = vi.mocked(knex.default({ client: Client_SQLite3 }));
	const queryBuilder = db.queryBuilder();

	const schemaWithNonSearchable = new SchemaBuilder()
		.collection('test', (c) => {
			c.field('id').uuid().primary();
			c.field('text').text();
			c.field('string').string().options({ searchable: false });
			c.field('float').float().options({ searchable: false });
			c.field('integer').integer();
		})
		.build();

	applySearch(
		db as any,
		schemaWithNonSearchable,
		queryBuilder,
		'1',
		'test',
		{},
		toAccess([{ collection: 'test', fields: ['*'] }]).read,
	);

	const rawQuery = queryBuilder.toSQL();

	// only text and integer should be searched, string and float are marked as non-searchable
	expect(rawQuery.sql).toEqual(`select * where (LOWER("test"."text") LIKE ? or "test"."integer" = ?)`);
	expect(rawQuery.bindings).toEqual(['%1%', 1]);
});

test(`Return falsy query when all searchable fields are excluded`, async () => {
	const db = vi.mocked(knex.default({ client: Client_SQLite3 }));
	const queryBuilder = db.queryBuilder();

	const schemaAllNonSearchable = new SchemaBuilder()
		.collection('test', (c) => {
			c.field('id').uuid().primary();
			c.field('text').text().options({ searchable: false });
			c.field('string').string().options({ searchable: false });
		})
		.build();

	applySearch(db as any, schemaAllNonSearchable, queryBuilder, 'test', 'test', {}, null);

	const rawQuery = queryBuilder.toSQL();

	expect(rawQuery.sql).toEqual(`select * where (1 = 0)`);
	expect(rawQuery.bindings).toEqual([]);
});

describe('union collection', () => {
	const live = schema.collections['test']!;

	const unionCollection = {
		...live,
		collection: 'directus_union_test',
		fields: {
			...live.fields,
			version_name: { ...live.fields['string']!, field: 'version_name' },
			version_type: { ...live.fields['string']!, field: 'version_type' },
		},
	};

	const versionedSchema = {
		...schema,
		collections: { ...schema.collections, directus_union_test: unionCollection },
		versioning: {
			test: {
				union: unionCollection,
				relations: [],
				shadow: { ...live, collection: 'directus_shadow_test' },
				link: null,
				tableRelations: [],
				referenceFields: [],
				references: {},
			},
		},
	} as unknown as SchemaOverview;

	test('Search live rows with the permissions of the collection and versions with the ones of the shadow table', () => {
		const db = vi.mocked(knex.default({ client: Client_SQLite3 }));
		const queryBuilder = db.queryBuilder();

		applySearch(
			db as any,
			versionedSchema,
			queryBuilder,
			'directus',
			'directus_union_test',
			{},
			toAccess([
				{ collection: 'test', fields: ['text'] },
				{ collection: 'directus_shadow_test', fields: ['string'] },
			]).read,
		);

		const rawQuery = queryBuilder.toSQL();

		expect(rawQuery.sql).toEqual(
			`select * where (("directus_union_test"."version_type" = ? and ((LOWER("directus_union_test"."text") LIKE ?))) or ("directus_union_test"."version_type" <> ? and ((LOWER("directus_union_test"."string") LIKE ?))))`,
		);

		expect(rawQuery.bindings).toEqual(['published', '%directus%', 'published', '%directus%']);
	});

	test('Never search the version fields', () => {
		const db = vi.mocked(knex.default({ client: Client_SQLite3 }));
		const queryBuilder = db.queryBuilder();

		applySearch(db as any, versionedSchema, queryBuilder, 'draft', 'directus_union_test', {}, null);

		const rawQuery = queryBuilder.toSQL();

		expect(rawQuery.sql).not.toContain('LOWER("directus_union_test"."version_');
	});
});
