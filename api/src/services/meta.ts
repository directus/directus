import type { AbstractServiceOptions, Accountability, Query, SchemaOverview } from '@directus/types';
import { mergeFilters } from '@directus/utils';
import type { Knex } from 'knex';
import { isArray } from 'lodash-es';
import { buildCountNode } from '../database/build-ast/build-count-node.js';
import getDatabase from '../database/index.js';
import { planRead } from '../database/plan-read/plan-read.js';
import { renderStatement } from '../database/render-read/render-statement.js';
import { fetchRules } from '../permissions/modules/fetch-rules/fetch-rules.js';
import { validateAccess } from '../permissions/modules/validate-access/validate-access.js';
import { isAdmin } from '../utils/is-admin.js';

export class MetaService {
	knex: Knex;
	accountability: Accountability | null;
	schema: SchemaOverview;

	constructor(options: AbstractServiceOptions) {
		this.knex = options.knex || getDatabase();
		this.accountability = options.accountability || null;
		this.schema = options.schema;
	}

	async getMetaForQuery(collection: string, query: any): Promise<Record<string, any> | undefined> {
		if (!query || !query.meta) return;

		const results = await Promise.all(
			query.meta.map((metaVal: string) => {
				if (metaVal === 'total_count') return this.totalCount(collection);
				if (metaVal === 'filter_count') return this.filterCount(collection, query);
				return undefined;
			}),
		);

		return results.reduce((metaObject: Record<string, any>, value, index) => {
			return {
				...metaObject,
				[query.meta![index]]: value,
			};
		}, {});
	}

	async totalCount(collection: string): Promise<number> {
		return this.filterCount(collection, {});
	}

	async filterCount(collection: string, query: Query): Promise<number> {
		const context = { knex: this.knex, schema: this.schema };

		let filter = query.filter ?? null;

		if (!isAdmin(this.accountability)) {
			await validateAccess(
				{
					accountability: this.accountability,
					action: 'read',
					collection,
				},
				context,
			);

			if (collection === 'directus_folders') {
				filter = mergeFilters(filter, { type: { _neq: 'flows' } });
			}
		}

		const rules = await fetchRules({ accountability: this.accountability, action: 'read' }, context);

		const node = buildCountNode({ collection, filter, search: query.search ?? null }, { schema: this.schema, rules });

		const { statement } = planRead(node, { count: true }).root;
		const records = await renderStatement(statement, { keys: [], pagination: null }, context);

		return Number((isArray(records) ? records[0]?.['count'] : records?.['count']) ?? 0);
	}
}
