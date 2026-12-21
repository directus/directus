import type { Knex } from 'knex';
import { getHelpers } from '../helpers/index.js';

export async function up(knex: Knex): Promise<void> {
	await setDefaults(knex, true);

	await knex('directus_settings').update({ mcp_oauth_enabled: true, mcp_oauth_cimd_enabled: true });
}

export async function down(knex: Knex): Promise<void> {
	await setDefaults(knex, false);
}

async function setDefaults(knex: Knex, value: boolean): Promise<void> {
	const columns = ['mcp_oauth_enabled', 'mcp_oauth_cimd_enabled'];

	// On Oracle, alter() re-adds the boolean check constraint on every run, and notNullable() fails with ORA-01442
	if (getHelpers(knex).schema.isOneOfClients(['oracle'])) {
		const defaults = columns.map((column) => knex.raw('?? DEFAULT ?', [column, value ? '1' : '0']).toQuery());

		await knex.raw(`ALTER TABLE ?? MODIFY (${defaults.join(', ')})`, ['directus_settings']);
		return;
	}

	await knex.schema.alterTable('directus_settings', (table) => {
		for (const column of columns) {
			table.boolean(column).defaultTo(value).notNullable().alter();
		}
	});
}
