import type { Item } from '@directus/types';
import { isNil } from 'lodash-es';
import type { ResolvedNode } from '../../build-ast/lib/build-node.js';
import { getAccessFlag } from '../../plan-read/lib/plan-statement.js';
import type { ReadStep } from '../../plan-read/plan-read.js';

export interface ParentLink {
	/** The bind list: unique, non-null, in first-seen order */
	keys: unknown[];
	/** The parent rows per key, as the merge looks them up: by `String(key)` for o2m, by the raw key otherwise */
	parents: Map<unknown, Item[]>;
}

/**
 * Collects a nested step's parent keys and the parent rows for each key. Runs on the parent rows before any merge
 * replaces a foreign key with its related row. An m2o or a2o skips the rows whose access flag is off.
 */
export function linkParents(parent: ResolvedNode, step: ReadStep, rows: Item[]): ParentLink {
	const child = step.child!;
	const keys: unknown[] = [];
	const parents = new Map<unknown, Item[]>();

	if (child.type === 'o2m') {
		const keyColumn = parent.keyColumns[0]!;

		for (const row of rows) {
			const key = row[keyColumn];

			if (isNil(key)) continue;

			// Compare as strings, since the nested rows' foreign keys may not share the key's type
			const id = String(key);

			if (parents.has(id)) {
				throw new Error(`Duplicate parent primary key '${id}' of '${parent.collection}' when merging o2m nested items`);
			}

			keys.push(key);
			parents.set(id, [row]);
		}

		return { keys, parents };
	}

	const flag = child.guardedBy.length > 0 ? getAccessFlag(child) : null;

	for (const row of rows) {
		if (flag && !row[flag]) continue;
		if (child.type === 'a2o' && row[child.collectionField!] !== step.node.collection) continue;

		const key = row[child.foreignKey];

		if (isNil(key)) continue;

		const linked = parents.get(key);

		if (linked) {
			linked.push(row);
		} else {
			keys.push(key);
			parents.set(key, [row]);
		}
	}

	return { keys, parents };
}
