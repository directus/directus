import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
	await knex.schema.alterTable('directus_settings', (table) => {
		table.boolean('mcp_oauth_enabled').defaultTo(true).notNullable().alter();
		table.boolean('mcp_oauth_cimd_enabled').defaultTo(true).notNullable().alter();
	});

	await knex('directus_settings').update({ mcp_oauth_enabled: true, mcp_oauth_cimd_enabled: true });
}

export async function down(knex: Knex): Promise<void> {
	await knex.schema.alterTable('directus_settings', (table) => {
		table.boolean('mcp_oauth_enabled').defaultTo(false).notNullable().alter();
		table.boolean('mcp_oauth_cimd_enabled').defaultTo(false).notNullable().alter();
	});
}
