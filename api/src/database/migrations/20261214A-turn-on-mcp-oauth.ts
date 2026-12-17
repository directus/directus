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
	// Oracle rejects restating NOT NULL on a column that already has it (ORA-01442) and keeps it when omitted,
	// while MySQL's MODIFY would drop it, so only Oracle skips it
	const restateNotNull = !getHelpers(knex).schema.isOneOfClients(['oracle']);

	await knex.schema.alterTable('directus_settings', (table) => {
		for (const column of ['mcp_oauth_enabled', 'mcp_oauth_cimd_enabled']) {
			const builder = table.boolean(column).defaultTo(value);

			if (restateNotNull) builder.notNullable();

			builder.alter();
		}
	});
}
