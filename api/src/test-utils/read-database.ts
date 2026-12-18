import type { Item } from '@directus/types';
import knex, { type Knex } from 'knex';
import { schema } from './build-ast.js';

const COLUMN_TYPES: Record<string, 'integer' | 'string' | 'text' | 'date' | 'json' | 'uuid'> = {
	integer: 'integer',
	string: 'string',
	text: 'text',
	date: 'date',
	json: 'json',
	uuid: 'uuid',
};

/**
 * An in-memory SQLite database with a table for each collection in the read path test `schema`, seeded with the given
 * rows. `places` and `kinds` are left out since SQLite has no geometry. Destroy it after the tests.
 */
export async function createReadDatabase(seed: Record<string, Item[]>): Promise<Knex> {
	const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });

	for (const [collection, { primary, fields }] of Object.entries(schema.collections)) {
		if (collection === 'places' || collection === 'kinds') continue;

		await db.schema.createTable(collection, (table) => {
			for (const { field, type } of Object.values(fields)) {
				if (type === 'alias') continue;

				const column = table[COLUMN_TYPES[type]!](field);
				if (field === primary) column.primary();
			}
		});
	}

	for (const [collection, rows] of Object.entries(seed)) {
		if (rows.length > 0) await db(collection).insert(rows);
	}

	return db;
}
