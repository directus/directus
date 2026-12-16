import type { Item } from '@directus/types';
import { pick } from 'lodash-es';
import { applyFunctionToColumnName } from '../../../utils/apply-function-to-column-name.js';
import type { ResolvedNode, ResolvedRelation } from '../../build-ast/lib/build-node.js';

/**
 * Keeps what each row of a node outputs (the requested fields, then the aliased ones) and drops the injected columns.
 * A node with nothing to output collapses each row to its `collapseKey` value. `a2o` marks a node reached through an
 * a2o child. Builds new rows and leaves the merged rows untouched.
 */
export function stripRows(node: ResolvedNode, rows: unknown, collapseKey: string, a2o = false): unknown {
	if (rows === null || rows === undefined) return rows;

	const { fields, aliases } = keptFields(node, a2o);

	const strip = (row: Item) => {
		if (fields.length === 0) return row[collapseKey];

		const kept = pick(row, fields, aliases);

		for (const child of node.relations) {
			kept[child.fieldKey] = stripChild(node, child, row, a2o);
		}

		return kept;
	};

	return Array.isArray(rows) ? rows.map(strip) : strip(rows as Item);
}

function keptFields(node: ResolvedNode, a2o: boolean): { fields: string[]; aliases: string[] } {
	if (a2o) {
		// TODO a2o nodes keep fields by name rather than field key, so aliased fields on a2o children are dropped, and
		// so are their aggregates
		const fields = node.output.filter(({ kind }) => kind !== 'aggregate').map(({ name }) => name);
		return { fields: fields.map(applyFunctionToColumnName), aliases: [] };
	}

	const fields: string[] = [];
	const aliases: string[] = [];

	for (const { fieldKey, aliased } of node.output) {
		if (aliased) aliases.push(fieldKey);
		else fields.push(applyFunctionToColumnName(fieldKey));
	}

	return { fields, aliases };
}

function stripChild(node: ResolvedNode, child: ResolvedRelation, row: Item, a2o: boolean): unknown {
	const value = row[child.fieldKey];

	if (child.type === 'a2o') {
		if (value === null || value === undefined) return value;

		// TODO an a2o node with no requested fields collapses using the parent's primary key name, so it's `undefined`
		// when the primary keys are named differently. Using its own row key fixes it but changes results.
		return stripRows(child.nodes[row[child.collectionField!]]!, value, node.keyColumns[0]!, true);
	}

	const [related] = Object.values(child.nodes) as [ResolvedNode];

	// TODO under an a2o node, an m2o with no requested fields collapses using the a2o node's primary key name rather
	// than its own
	const collapseKey = a2o && child.type === 'm2o' ? node.keyColumns[0]! : related.keyColumns[0]!;

	return stripRows(related, value, collapseKey);
}
