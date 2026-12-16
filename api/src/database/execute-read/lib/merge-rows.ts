import type { Item } from '@directus/types';
import { isNil } from 'lodash-es';
import type { ResolvedNode, ResolvedRelation } from '../../build-ast/lib/build-node.js';
import { getAccessFlag } from '../../plan-read/lib/plan-statement.js';
import type { ReadStep } from '../../plan-read/plan-read.js';
import type { ParentLink } from './link-parents.js';

/**
 * Puts a nested step's rows under their parent rows, at `child.fieldKey`. `slice` applies the o2m node's page, offset
 * and limit to each parent's rows. An m2o or a2o leaves the rows whose access flag is off to `hideRelations`.
 */
export function mergeRows(
	parent: ResolvedNode,
	step: ReadStep,
	link: ParentLink,
	rows: Item[],
	parentRows: Item[],
	options: { slice: boolean },
): void {
	const child = step.child!;

	switch (child.type) {
		case 'm2o':
			return mergeM2O(child, step.node, link, rows, parentRows);

		case 'o2m':
			return mergeO2M(parent, child, step.node, link, rows, parentRows, options.slice);

		case 'a2o':
			return mergeA2O(child, step.node, rows, parentRows);
	}
}

function mergeM2O(child: ResolvedRelation, node: ResolvedNode, link: ParentLink, rows: Item[], parentRows: Item[]) {
	const keyColumn = node.keyColumns[0]!;
	const hidden = isHidden(child);

	for (const row of parentRows) {
		if (!hidden(row)) row[child.fieldKey] = null;
	}

	// The link has no null key, so a nested row whose key the user can't read is skipped
	for (const nested of rows) {
		for (const row of link.parents.get(nested[keyColumn]) ?? []) {
			row[child.fieldKey] = nested;
		}
	}
}

function mergeO2M(
	parent: ResolvedNode,
	child: ResolvedRelation,
	node: ResolvedNode,
	link: ParentLink,
	rows: Item[],
	parentRows: Item[],
	slice: boolean,
) {
	const { fieldKey } = child;
	const parentKey = parent.keyColumns[0]!;
	const flagged = child.guardedBy.length > 0;
	const allowed: boolean[] = [];

	for (const row of parentRows) {
		const value = row[fieldKey];

		// The first merge reads the access flag the statement selected; later batches read the list or null it left
		allowed.push(!flagged || !!value);

		if (!Array.isArray(value)) {
			// Remove the flag's key so the list lands at the end of the row
			delete row[fieldKey];
			row[fieldKey] = [];
		}
	}

	const toAddToAllParents: Item[] = [];

	for (const nested of rows) {
		if (nested === null) continue;

		const foreignKey = nested[child.foreignKey];

		// A json or csv foreign key holds a list, and those rows go to every parent
		if (Array.isArray(foreignKey)) {
			toAddToAllParents.push(nested);
			continue;
		}

		// If the foreign key was itself expanded as an m2o, it now holds the parent row
		const key = foreignKey?.[parentKey] ?? foreignKey;

		if (isNil(key)) continue;

		const [row] = link.parents.get(String(key)) ?? [];

		row?.[fieldKey].push(nested);
	}

	const { limit, offset, page, sort } = node.query;
	const compare = sort?.[0] ? compareBy(sort[0].raw) : null;

	parentRows.forEach((row, index) => {
		if (!allowed[index]) {
			row[fieldKey] = null;
			return;
		}

		let list: Item[] = row[fieldKey];

		list.push(...toAddToAllParents);

		if (slice) {
			if (page && page > 1) list = list.slice(limit * (page - 1));
			if (offset && offset >= 0) list = list.slice(offset);
			if (limit !== -1) list = list.slice(0, limit);
		}

		row[fieldKey] = compare ? list.sort(compare) : list;
	});
}

/** Re-sorts in JS by the node's first sort as written, nulls last */
function compareBy(sort: string): (a: Item, b: Item) => number {
	const order = sort.startsWith('-') ? 'desc' : 'asc';
	const column = order === 'desc' ? sort.substring(1) : sort;

	return (a, b) => {
		if (a[column] === b[column]) return 0;
		if (a[column] === null) return 1;
		if (b[column] === null) return -1;

		if (order === 'asc') return a[column] < b[column] ? -1 : 1;

		return a[column] < b[column] ? 1 : -1;
	};
}

/**
 * Puts the step's rows under the parents that point at its collection. Parents pointing at a collection without a step
 * get null.
 */
function mergeA2O(child: ResolvedRelation, node: ResolvedNode, rows: Item[], parentRows: Item[]) {
	const keyColumn = node.keyColumns[0]!;
	const byKey = new Map<string, Item>();

	for (const nested of rows) {
		const id = String(nested[keyColumn]);
		if (!byKey.has(id)) byKey.set(id, nested);
	}

	const hidden = isHidden(child);

	for (const row of parentRows) {
		if (hidden(row)) continue;

		const collection = row[child.collectionField!];

		if (collection !== node.collection) {
			if (!Object.hasOwn(child.nodes, collection)) row[child.fieldKey] = null;
			continue;
		}

		const value = row[child.foreignKey];
		const key = value?.[keyColumn] ?? value;

		// Fall back to loose equality so a key written non-canonically (`'01'`) still matches
		const match = (!isNil(key) && byKey.get(String(key))) || rows.find((nested) => nested[keyColumn] == key);

		row[child.fieldKey] = match || null;
	}
}

/** Whether a row's access flag hides the relation. The row keeps its foreign key, which an o2m merge above may read. */
function isHidden(child: ResolvedRelation): (row: Item) => boolean {
	if (child.guardedBy.length === 0) return () => false;

	const flag = getAccessFlag(child);

	return (row) => !row[flag];
}
