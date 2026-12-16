import type { ResolvedNode, ResolvedRelation } from '../build-ast/lib/build-node.js';
import { type PlanOptions, planStatement, type ReadPerParent, type ReadStatement } from './lib/plan-statement.js';

export interface ReadPlan {
	root: ReadStep;
}

export interface ReadStep {
	/** The node the statement reads; for a2o, one related collection's node */
	node: ResolvedNode;
	/** The parent relation these rows merge into; null at the root */
	child: ResolvedRelation | null;
	statement: ReadStatement;
	/** In child order; one per related collection for a2o */
	nested: ReadStep[];
}

/**
 * Plans the SQL statements of a resolved read as plain data, one step per node. `flagsOnly` and `count` plan only the
 * root statement, which the caller renders and runs.
 */
export function planRead(node: ResolvedNode, options?: PlanOptions): ReadPlan {
	if (options?.flagsOnly || options?.count) {
		return { root: { node, child: null, statement: planStatement(node, null, options), nested: [] } };
	}

	return { root: planStep(node, null) };
}

function planStep(node: ResolvedNode, child: ResolvedRelation | null): ReadStep {
	let linkColumn: string | null = null;

	if (child) linkColumn = child.type === 'o2m' ? child.foreignKey : node.keyColumns[0]!;

	const statement = planStatement(node, linkColumn);

	if (child?.type === 'o2m') statement.perParent = planPerParent(node, child, statement);

	return {
		node,
		child,
		statement,
		nested: node.relations.flatMap((nested) => Object.values(nested.nodes).map((sub) => planStep(sub, nested))),
	};
}

/**
 * Applies an o2m node's limit, offset and page per parent in SQL, the same way `mergeRows` slices them. Returns `null`
 * when the merge has to slice instead: without a limit, for aggregates, and for a json or csv foreign key, whose rows
 * go to every parent.
 */
function planPerParent(node: ResolvedNode, child: ResolvedRelation, statement: ReadStatement): ReadPerParent | null {
	const { limit, offset, page } = node.query;
	const foreignKey = node.columns.find(({ fieldKey }) => fieldKey === child.foreignKey);

	if (limit === -1 || statement.aggregate) return null;
	if (!foreignKey || foreignKey.field.type === 'json' || foreignKey.field.type === 'csv') return null;

	const table = statement.source.alias;

	return {
		partition: { table, column: child.foreignKey },
		keyColumn: { table, column: node.keyColumns[0]! },
		skip: (page && page > 1 ? limit * (page - 1) : 0) + (offset && offset > 0 ? offset : 0),
		limit,
	};
}
