import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
	await knex.schema.alterTable('directus_settings', (table) => {
		table.dropColumn('mcp_system_prompt_enabled');
		table.dropColumn('mcp_system_prompt');
	});
}

export async function down(knex: Knex): Promise<void> {
	await knex.schema.alterTable('directus_settings', (table) => {
		table.boolean('mcp_system_prompt_enabled').defaultTo(true).notNullable();
		table.text('mcp_system_prompt').defaultTo(null).nullable();
	});
}
