import { useEnv } from '@directus/env';
import type { Accountability, Item, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { cloneDeep, merge } from 'lodash-es';
import type { Access } from '../../permissions/types.js';
import { PayloadService } from '../../services/payload.js';
import type { AST, NestedCollectionNode, O2MNode, ReadLevel, ValidatedAST } from '../../types/ast.js';
import { extractFunctionName } from '../../utils/extract-function-name.js';
import { applyVersionedRead, formatVersionedLevel } from '../../versioning/run.js';
import { getUnionSchema } from '../../versioning/schema.js';
import { getDBQuery } from './lib/get-db-query.js';
import { parseCurrentLevel } from './lib/parse-current-level.js';
import { applyFunctionToColumnName } from './utils/apply-function-to-column-name.js';
import { applyParentFilters } from './utils/apply-parent-filters.js';
import { mergeWithParentItems } from './utils/merge-with-parent-items.js';
import { removeTemporaryFields } from './utils/remove-temporary-fields.js';

export interface RunAstOptions {
	/**
	 * Whether to strip out the fields that were only added to nest the items, f.e. keys. Defaults to `true`
	 */
	stripNonRequested?: boolean;
}

export interface RunAstContext {
	schema: SchemaOverview;
	knex: Knex;
	/**
	 * Access the AST was validated with, see `validateAst`. `null` for full access
	 */
	access: Access | null;
	/**
	 * Only for the payload transforms, which decrypt encrypted fields for the system (`null`) only
	 */
	accountability: Accountability | null;
}

/**
 * Executes an AST from `validateAst` against the database and returns the items of its root collection.
 *
 * Every level is one query. Nested relations are read with their own queries, restricted to the keys of their parent
 * items (o2m in batches of `RELATIONAL_BATCH_SIZE`), and merged into them. The permission `cases` filter the items and
 * null out the fields a case doesn't allow, and the results go through the `read` payload transforms. A versioned AST
 * reads the live and shadow rows of each collection together.
 */
export async function runAst(ast: ValidatedAST, options: RunAstOptions, context: RunAstContext): Promise<Item[]> {
	// The root is never an a2o node, so this will always be an array
	return runNode(ast, { ...options, nested: false }, context) as Promise<Item[]>;
}

type RunNodeOptions = RunAstOptions & {
	/** The node is nested in another one, whose items its items are merged into */
	nested: boolean;
};

/**
 * `runAst` for the root or one of its nested nodes, which it recurses into. a2o nodes return their items per collection
 */
async function runNode(
	originalAST: AST | NestedCollectionNode,
	options: RunNodeOptions,
	context: RunAstContext,
): Promise<Item[] | Record<string, Item[]>> {
	const ast = cloneDeep(originalAST);
	const { knex, accountability, access } = context;

	// Every level of a versioned read reads from a union collection, which the union schema adds
	const schema = ast.versioned ? getUnionSchema(context.schema) : context.schema;

	if (ast.type === 'a2o') {
		const results: Record<string, Item[]> = {};

		for (const collection of ast.names) {
			results[collection] = await run({
				collection,
				children: ast.children[collection]!,
				query: ast.query[collection]!,
				cases: ast.cases[collection] ?? [],
			});
		}

		return results;
	}

	return run({
		collection: ast.name,
		children: ast.children,
		query: ast.query,
		cases: ast.cases,
	});

	/**
	 * Reads one level of the AST and recursively resolves its nested relations.
	 *
	 * 1. Levels with versioning are read from the union collection of their collection instead, see `applyVersionedRead`.
	 * 2. Determines the columns to select and the nested relational nodes of this level.
	 * 3. Queries the items of this level, applying the permission `cases`.
	 * 4. Runs the raw rows through the payload transforms, and formats versioned rows (`formatVersionedLevel`).
	 * 5. Limits every nested node to the fetched items (`applyParentFilters`), fetches it with a nested `runNode` call
	 *    (o2m in batches of `RELATIONAL_BATCH_SIZE`, honoring per-item field access flags) and merges the results into
	 *    the parent items.
	 * 6. For the root call, strips fields that were only added for nesting.
	 *
	 * @returns The items of this level with their nested relations
	 */
	async function run(level: ReadLevel): Promise<Item[]> {
		const env = useEnv();

		const collectionVersioning = ast.versioned
			? applyVersionedRead(level, schema, knex, access?.read ?? null)
			: undefined;

		const { collection, children, query, cases, source } = level;

		// Retrieve the database columns to select in the current AST
		const { fieldNodes, primaryKeyField, nestedCollectionNodes } = await parseCurrentLevel(
			schema,
			collection,
			children,
			query,
		);

		const o2mNodes = nestedCollectionNodes.filter((node): node is O2MNode => node.type === 'o2m');

		// The actual knex query builder instance. This is a promise that resolves with the raw items from the db
		const dbQuery = getDBQuery(
			{
				table: collection,
				fieldNodes,
				o2mNodes,
				query,
				cases,
				// Relational filters and search restrict related items with the read rules
				rules: access?.read ?? null,
				source,
			},
			{ schema, knex },
		);

		const rawItems: Item[] = await dbQuery;

		// Run the items through the special transforms
		const payloadService = new PayloadService(collection, { accountability, knex, schema });

		// Build alias map that includes auto-generated json function field mappings
		// so processJsonFunctionResults can detect and parse stringified JSON values
		const aliasMap: Record<string, string> = { ...query.alias };

		for (const child of children) {
			if (child.type === 'functionField' && extractFunctionName(child.name) === 'json') {
				const alias = applyFunctionToColumnName(child.fieldKey);
				aliasMap[alias] = child.name;
			}
		}

		let items: Item[] = await payloadService.processValues('read', rawItems, aliasMap, query.aggregate ?? {});

		if (items.length === 0) return items;

		// Formatted before the nested nodes are read, so merging sees the same rows as the parent of a nested read
		if (collectionVersioning) items = formatVersionedLevel(items, level, collectionVersioning, knex);

		// Apply the `_in` filters to the nested collection batches
		const nestedNodes = applyParentFilters(schema, nestedCollectionNodes, items);

		for (const nestedNode of nestedNodes) {
			if (nestedNode.type === 'o2m') {
				let hasMore = true;

				let batchCount = 0;

				// With a `whenCase` the field isn't allowed on every item, so the query selects a per-item access flag under its key
				const hasWhenCase = nestedNode.whenCase && nestedNode.whenCase.length > 0;
				let fieldAllowed: boolean | boolean[] = true;

				if (hasWhenCase) {
					// Extract flag and remove field from item, so it can be populated with the actual items
					fieldAllowed = [];

					for (const item of items) {
						fieldAllowed.push(!!item[nestedNode.fieldKey]);
						delete item[nestedNode.fieldKey];
					}
				}

				while (hasMore) {
					const node = merge({}, nestedNode, {
						query: {
							limit: env.RELATIONAL_BATCH_SIZE,
							offset: batchCount * env.RELATIONAL_BATCH_SIZE,
							page: null,
						},
					});

					const nestedItems = (await runNode(node, { nested: true }, { ...context, schema })) as Item[];

					items = mergeWithParentItems(schema, nestedItems, items, nestedNode, fieldAllowed) as Item[];

					if (nestedItems.length < env.RELATIONAL_BATCH_SIZE) {
						hasMore = false;
					}

					batchCount++;
				}
			} else {
				const node = merge({}, nestedNode, {
					query: { limit: -1 },
				});

				const nestedItems = await runNode(node, { nested: true }, { ...context, schema });

				// Merge all fetched nested records with the parent items
				items = mergeWithParentItems(schema, nestedItems, items, nestedNode, true) as Item[];
			}
		}

		// Keys only selected for nesting are removed once the whole tree is merged; the o2m access flags were removed above
		if (!options.nested && options.stripNonRequested !== false) {
			items = removeTemporaryFields(schema, items, originalAST, primaryKeyField) as Item[];
		}

		return items;
	}
}
