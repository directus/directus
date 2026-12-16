import { useEnv } from '@directus/env';
import type { Accountability, Aggregate, Item, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { chunk } from 'lodash-es';
import { PayloadService } from '../../services/payload.js';
import type { ResolvedNode } from '../build-ast/lib/build-node.js';
import { getHelpers } from '../helpers/index.js';
import type { ReadPlan, ReadStep } from '../plan-read/plan-read.js';
import { type ReadParams, renderStatement } from '../render-read/render-statement.js';
import { bindStep, mergeUserKeys } from './lib/bind-step.js';
import { hasHiddenRelations, hideRelations } from './lib/hide-relations.js';
import { linkParents } from './lib/link-parents.js';
import { mergeRows } from './lib/merge-rows.js';
import { stripRows } from './lib/strip-rows.js';

export interface ExecuteContext {
	knex: Knex;
	/** Only for `PayloadService` and `renderStatement` */
	schema: SchemaOverview;
	accountability: Accountability | null;
	/** Drops columns the read needed but the query didn't ask for */
	stripNonRequested: boolean;
}

/**
 * Runs a planned read: each step's statement, with its nested steps' rows merged in, then strips the injected columns
 * from the root down.
 */
export async function executePlan(plan: ReadPlan, context: ExecuteContext): Promise<Item[]> {
	const { root } = plan;
	const rows = await runStep(root, { keys: [], pagination: null }, context);

	if (hasHiddenRelations(root.node)) hideRelations(root.node, rows);

	if (!context.stripNonRequested) return rows;

	return stripRows(root.node, rows, root.node.keyColumns[0]!) as Item[];
}

/** Fetches a step's rows, then runs its nested steps and merges their rows in, child by child */
async function runStep(step: ReadStep, params: ReadParams, context: ExecuteContext): Promise<Item[]> {
	const rows = await fetchRows(step, params, context);

	if (rows.length === 0) return rows;

	const { node } = step;

	// Link every child before the first merge, which replaces foreign keys with related rows
	const links = new Map(step.nested.map((nested) => [nested, linkParents(node, nested, rows)]));

	for (const child of node.relations) {
		const steps = step.nested.filter((nested) => nested.child === child);

		if (child.type === 'o2m') {
			const [nested] = steps as [ReadStep];
			const link = links.get(nested)!;
			const size = Number(useEnv()['RELATIONAL_BATCH_SIZE']);
			const chunks = chunkKeys(nested, link.keys, context);

			// When cut per parent in SQL or split across chunks, collect all batches and merge once
			const cut = nested.statement.perParent !== null;
			const mergeOnce = cut || chunks.length !== 1;
			const nestedRows: Item[] = [];

			for (const keys of chunks) {
				for (let batch = 0; ; batch++) {
					const batchRows = await runStep(nested, bindStep(nested, keys, batch), context);

					// TODO each batch re-applies offset and page to the rows merged so far, so rows past
					// RELATIONAL_BATCH_SIZE get skipped more than once. Merging once fixes it but changes results.
					if (mergeOnce) nestedRows.push(...batchRows);
					else mergeRows(node, nested, link, batchRows, rows, { slice: true });

					if (batchRows.length < size) break;
				}
			}

			if (mergeOnce) mergeRows(node, nested, link, nestedRows, rows, { slice: !cut });

			continue;
		}

		// An a2o child with no readable collection has no step, so its field is null
		if (steps.length === 0) {
			for (const row of rows) row[child.fieldKey] = null;
			continue;
		}

		const nestedRows: Item[][] = [];

		for (const nested of steps) {
			const stepRows: Item[] = [];

			for (const keys of chunkKeys(nested, links.get(nested)!.keys, context)) {
				stepRows.push(...(await runStep(nested, bindStep(nested, keys, 0), context)));
			}

			nestedRows.push(stepRows);
		}

		steps.forEach((nested, index) => {
			mergeRows(node, nested, links.get(nested)!, nestedRows[index]!, rows, { slice: true });
		});
	}

	return rows;
}

async function fetchRows(step: ReadStep, params: ReadParams, context: ExecuteContext): Promise<Item[]> {
	const { knex, schema, accountability } = context;
	const { node } = step;

	const rows = await renderStatement(step.statement, params, { knex, schema });
	const payloadService = new PayloadService(node.collection, { accountability, knex, schema });

	return payloadService.processValues('read', rows, node.aliasMap, aggregateOf(node)) as Promise<Item[]>;
}

/**
 * Splits the key list (already merged into the user's `_in`) into lists that fit the database's binding cap alongside
 * the statement's other bindings, or the cap alone where it limits a single list. Returns one list when the keys fit,
 * or when the other bindings already fill the cap, in which case the query fails.
 */
function chunkKeys(step: ReadStep, keys: unknown[], context: ExecuteContext): unknown[][] {
	if (keys.length === 0) return [];

	keys = mergeUserKeys(step, keys);

	const { capabilities } = getHelpers(context.knex);
	const cap = capabilities.getMaxBindings();

	if (cap === Infinity) return [keys];

	let size = cap;

	if (capabilities.getMaxBindingsScope() === 'statement') {
		// A later o2m batch binds an offset too
		const { bindings } = renderStatement(step.statement, bindStep(step, [], 1), context).toSQL();
		size = cap - bindings.length;
	}

	if (keys.length <= size || size <= 0) return [keys];

	return chunk(keys, size);
}

/** The node's aggregate as the query wrote it, for processing aggregate results */
function aggregateOf(node: ResolvedNode): Aggregate {
	const aggregate: Record<string, string[]> = {};

	for (const { fn, path } of node.query.aggregates ?? []) {
		(aggregate[fn] ??= []).push(path ? path.parts.join('.') : '*');
	}

	return aggregate;
}
