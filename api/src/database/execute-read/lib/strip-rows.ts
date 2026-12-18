import type { Item } from '@directus/types';
import { pick } from 'lodash-es';
import type { ASTNode, ResolvedRelation } from '../../build-ast/lib/build-node.js';

/**
 * Keeps what each row of a node outputs, in output order, and drops the injected columns.
 * A node with nothing to output collapses each row to its `collapseKey` value. `a2o` marks a node reached through an
 * a2o child. Builds new rows and leaves the merged rows untouched.
 */
export function stripRows(node: ASTNode, rows: unknown, collapseKey: string, a2o = false): unknown {
	if (rows === null || rows === undefined) return rows;

	const fields = node.outputPaths.map((path) => path[0]!);

	const strip = (row: Item) => {
		if (fields.length === 0) return row[collapseKey];

		const kept = pick(row, fields);

		for (const child of node.relations) {
			kept[child.fieldKey] = stripChild(node, child, row, a2o);
		}

		return kept;
	};

	return Array.isArray(rows) ? rows.map(strip) : strip(rows as Item);
}

function stripChild(node: ASTNode, child: ResolvedRelation, row: Item, a2o: boolean): unknown {
	const value = row[child.fieldKey];

	if (child.type === 'a2o') {
		if (value === null || value === undefined) return value;

		// TODO an a2o node with no requested fields collapses using the parent's primary key name, so it's `undefined`
		// when the primary keys are named differently. Using its own row key fixes it but changes results.
		return stripRows(child.nodes[row[child.collectionField]]!, value, node.keyColumns[0]!, true);
	}

	const [related] = Object.values(child.nodes) as [ASTNode];

	// TODO under an a2o node, an m2o with no requested fields collapses using the a2o node's primary key name rather
	// than its own
	const collapseKey = a2o && child.type === 'm2o' ? node.keyColumns[0]! : related.keyColumns[0]!;

	return stripRows(related, value, collapseKey);
}
