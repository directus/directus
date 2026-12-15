import type { Filter, Query } from '@directus/types';
import type { AST, ChildNode, NestedCollectionNode } from '../../../../types/ast.js';
import { getUnaliasedFieldKey } from '../../../utils/get-unaliased-field-key.js';

/**
 * A collection read of the AST: the root, an m2o or o2m node, or one related collection of an a2o node. Its properties
 * read and write the node, so a2o nodes don't need to be handled separately.
 */
export type CollectionNode = {
	node: AST | NestedCollectionNode;
	collection: string;
	/**
	 * Query path of the level by real field names, never aliases, so it matches the paths of the query. Uses
	 * `field:collection` for the related collections of a2o nodes.
	 */
	path: string[];
	parent: CollectionNode | null;
	children: ChildNode[];
	query: Query;
	/** The level is part of a versioned read, see `AST['versioned']` */
	readonly versioned: boolean;
	cases: Filter[];
};

/**
 * Levels of the AST, parents before their children. The children of a level are read after it has been handled, so
 * they can be replaced while iterating.
 */
export function* walkAst(ast: AST): Generator<CollectionNode> {
	yield* walk(createLevel(ast, ast.name, [], null));
}

function* walk(level: CollectionNode): Generator<CollectionNode> {
	yield level;

	for (const child of level.children) {
		if (child.type === 'a2o') {
			for (const collection of child.names) {
				yield* walk(
					createLevel(child, collection, [...level.path, `${getUnaliasedFieldKey(child)}:${collection}`], level),
				);
			}
		} else if (child.type === 'm2o') {
			yield* walk(
				createLevel(child, child.relation.related_collection!, [...level.path, getUnaliasedFieldKey(child)], level),
			);
		} else if (child.type === 'o2m') {
			yield* walk(createLevel(child, child.relation.collection, [...level.path, getUnaliasedFieldKey(child)], level));
		}
	}
}

function createLevel(
	node: AST | NestedCollectionNode,
	collection: string,
	path: string[],
	parent: CollectionNode | null,
): CollectionNode {
	const level = { node, collection, path, parent, versioned: node.versioned } as CollectionNode;

	for (const key of ['children', 'query', 'cases'] as const) {
		// a2o nodes hold these per related collection
		const [target, property]: [Record<string, any>, string] =
			node.type === 'a2o' ? [node[key], collection] : [node, key];

		Object.defineProperty(level, key, {
			enumerable: true,
			get: () => target[property] ?? (key === 'query' ? undefined : []),
			set: (value) => {
				target[property] = value;
			},
		});
	}

	return level;
}
