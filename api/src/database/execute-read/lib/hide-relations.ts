import type { Item } from '@directus/types';
import type { ResolvedNode } from '../../build-ast/lib/build-node.js';
import { getAccessFlag } from '../../plan-read/lib/plan-statement.js';

/** Whether any node of the tree has an m2o or a2o behind an access flag */
export function hasHiddenRelations(node: ResolvedNode): boolean {
	return node.relations.some(
		(relation) =>
			(relation.type !== 'o2m' && relation.guardedBy.length > 0) ||
			Object.values(relation.nodes).some(hasHiddenRelations),
	);
}

/**
 * Nulls each m2o and a2o whose access flag is off and drops the flags, from the root down. Runs once every merge is
 * done, since an o2m merge still reads the foreign key the hidden relation holds. A row several parents share, as an
 * m2o's often is, is visited once.
 */
export function hideRelations(node: ResolvedNode, rows: Item[], visited = new WeakSet<Item>()): void {
	for (const row of rows) {
		if (visited.has(row)) continue;

		visited.add(row);

		for (const relation of node.relations) {
			if (relation.type !== 'o2m' && relation.guardedBy.length > 0) {
				const flag = getAccessFlag(relation);

				if (!row[flag]) row[relation.fieldKey] = null;

				delete row[flag];
			}

			const value = row[relation.fieldKey];

			if (value === null || typeof value !== 'object') continue;

			const related =
				relation.type === 'a2o'
					? relation.nodes[row[relation.collectionField!]]
					: (Object.values(relation.nodes)[0] as ResolvedNode);

			if (!related) continue;

			const nested = (Array.isArray(value) ? value : [value]).filter((item) => item && typeof item === 'object');

			hideRelations(related, nested, visited);
		}
	}
}
