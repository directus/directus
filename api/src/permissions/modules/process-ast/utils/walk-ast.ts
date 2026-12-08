import type { Filter, Query } from '@directus/types';
import type { AST, FieldNode, FunctionFieldNode, NestedCollectionNode } from '../../../../types/ast.js';
import { getUnaliasedFieldKey } from '../../../utils/get-unaliased-field-key.js';

/**
 * A collection read of the AST: the root, an m2o or o2m node, or one related collection of an a2o node, so a2o nodes
 * don't need to be handled separately.
 */
export type CollectionNode = {
	readonly collection: string;
	/**
	 * Query path of the level by real field names, never aliases, so it matches the paths of the query. Uses
	 * `field:collection` for the related collections of a2o nodes.
	 */
	readonly path: string[];
	readonly children: (NestedCollectionNode | FieldNode | FunctionFieldNode)[];
	readonly query: Query;
	cases: Filter[];
};

/**
 * Levels of the AST, parents before their children
 */
export function* walkAst(ast: AST, node?: CollectionNode): Generator<CollectionNode> {
	node ??= {
		collection: ast.name,
		path: [],
		children: ast.children,
		query: ast.query,
		get cases() {
			return ast.cases;
		},
		set cases(cases) {
			ast.cases = cases;
		},
	};

	yield node;

	for (const child of node.children) {
		if (child.type === 'a2o') {
			for (const collection of child.names) {
				yield* walkAst(ast, {
					collection,
					path: [...node.path, `${getUnaliasedFieldKey(child)}:${collection}`],
					children: child.children[collection] ?? [],
					query: child.query[collection]!,
					get cases() {
						return child.cases[collection] ?? [];
					},
					set cases(cases) {
						child.cases[collection] = cases;
					},
				});
			}
		} else if (child.type === 'm2o' || child.type === 'o2m') {
			yield* walkAst(ast, {
				collection: child.type === 'm2o' ? child.relation.related_collection! : child.relation.collection,
				path: [...node.path, getUnaliasedFieldKey(child)],
				children: child.children,
				query: child.query,
				get cases() {
					return child.cases;
				},
				set cases(cases) {
					child.cases = cases;
				},
			});
		}
	}
}
