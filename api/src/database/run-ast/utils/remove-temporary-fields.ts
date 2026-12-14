import type { Item, SchemaOverview } from '@directus/types';
import { toArray } from '@directus/utils';
import { cloneDeep, pick } from 'lodash-es';
import { VERSION_FIELD } from '../../../services/version-tables/constants.js';
import type { AST, ChildNode, NestedCollectionNode } from '../../../types/ast.js';
import { isLiveRow } from '../../../versioning/run.js';
import { applyFunctionToColumnName } from './apply-function-to-column-name.js';

export function removeTemporaryFields(
	schema: SchemaOverview,
	rawItem: Item | Item[],
	ast: AST | NestedCollectionNode,
	primaryKeyField: string,
	parentItem?: Item,
): null | Item | Item[] {
	const rawItems = cloneDeep(toArray(rawItem));
	const items: Item[] = [];

	if (ast.type === 'a2o') {
		const fields: Record<string, string[]> = {};
		const nestedCollectionNodes: Record<string, NestedCollectionNode[]> = {};

		for (const relatedCollection of ast.names) {
			if (!fields[relatedCollection]) fields[relatedCollection] = [];
			if (!nestedCollectionNodes[relatedCollection]) nestedCollectionNodes[relatedCollection] = [];

			for (const child of ast.children[relatedCollection]!) {
				if (child.type === 'version') continue;

				if (child.type === 'field' || child.type === 'functionField') {
					fields[relatedCollection]!.push(child.name);
				} else {
					fields[relatedCollection]!.push(child.fieldKey);
					nestedCollectionNodes[relatedCollection]!.push(child);
				}
			}
		}

		for (const rawItem of rawItems) {
			const relatedCollection: string = parentItem?.[ast.relation.meta!.one_collection_field!];

			if (rawItem === null || rawItem === undefined) return rawItem;

			let item = rawItem;

			for (const nestedNode of nestedCollectionNodes[relatedCollection]!) {
				item[nestedNode.fieldKey] = removeTemporaryFields(
					schema,
					item[nestedNode.fieldKey],
					nestedNode,
					schema.collections[nestedNode.relation.collection]!.primary,
					item,
				);
			}

			const versionFields = getVersionFields(ast.children[relatedCollection]!);

			item =
				fields[relatedCollection]!.length > 0 || versionFields.length > 0
					? pickFields(rawItem, fields[relatedCollection]!, [], versionFields)
					: rawItem[primaryKeyField];

			items.push(item);
		}
	} else {
		const fields: string[] = [];
		const aliasFields: string[] = [];
		const nestedCollectionNodes: NestedCollectionNode[] = [];

		for (const child of ast.children) {
			if (child.type === 'version') continue;

			if ('alias' in child && child.alias === true) {
				aliasFields.push(child.fieldKey);
			} else {
				fields.push(child.fieldKey);
			}

			if (child.type !== 'field' && child.type !== 'functionField') {
				nestedCollectionNodes.push(child);
			}
		}

		const versionFields = getVersionFields(ast.children);

		// Aggregate results only hold the requested aggregates, so they're kept as a whole
		if (ast.query?.aggregate) {
			fields.push(...Object.keys(ast.query.aggregate));
		}

		for (const rawItem of rawItems) {
			if (rawItem === null || rawItem === undefined) return rawItem;

			let item = rawItem;

			for (const nestedNode of nestedCollectionNodes) {
				item[nestedNode.fieldKey] = removeTemporaryFields(
					schema,
					item[nestedNode.fieldKey],
					nestedNode,
					nestedNode.type === 'm2o'
						? schema.collections[nestedNode.relation.related_collection!]!.primary
						: schema.collections[nestedNode.relation.collection]!.primary,
					item,
				);
			}

			if (fields.length > 0 || versionFields.length > 0) {
				item = pickFields(rawItem, fields, aliasFields, versionFields);
			} else if (ast.versioned && !isLiveRow(rawItem)) {
				// Versions don't necessarily have a primary key, they're returned by their version id instead
				item = { [VERSION_FIELD]: rawItem[VERSION_FIELD]?.id ?? null };
			} else {
				item = rawItem[primaryKeyField];
			}

			items.push(item);
		}
	}

	return Array.isArray(rawItem) ? items : items[0]!;
}

/**
 * Pick the requested fields of a row, with the requested version system fields under `directus_version`. Only the `id`
 * is returned as the value itself, like the key of an m2o relation.
 */
function pickFields(rawItem: Item, fields: string[], aliasFields: string[], versionFields: string[]): Item {
	const item = pick(rawItem, fields.map(applyFunctionToColumnName), aliasFields);
	const version = rawItem[VERSION_FIELD] ?? {};

	if (versionFields.length === 1 && versionFields[0] === `${VERSION_FIELD}.id`) {
		item[VERSION_FIELD] = version.id ?? null;
	} else if (versionFields.length > 0) {
		item[VERSION_FIELD] = pick(
			version,
			versionFields.map((field) => field.slice(VERSION_FIELD.length + 1)),
		);
	}

	return item;
}

/**
 * Requested version fields of a level, `directus_version` or `directus_version.<key>`
 */
function getVersionFields(children: ChildNode[]): string[] {
	return children.flatMap((child) => (child.type === 'version' ? [child.fieldKey] : []));
}
