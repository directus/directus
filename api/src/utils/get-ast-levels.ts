import type { Filter, Query } from '@directus/types';
import type { AST, FieldNode, FunctionFieldNode, NestedCollectionNode } from '../types/ast.js';

/**
 * A collection read of the AST: the root, an m2o or o2m node, or one related collection of an a2o node, so a2o nodes
 * don't need to be handled separately.
 */
export type AstLevel = {
	readonly collection: string;
	/** Query path of the level, with `field:collection` for the related collections of a2o nodes */
	readonly path: string[];
	readonly children: (NestedCollectionNode | FieldNode | FunctionFieldNode)[];
	readonly query: Query;
	cases: Filter[];
};

/**
 * Levels of the AST, parents before their children
 */
export function* getAstLevels(ast: AST): Generator<AstLevel> {
	yield* walk({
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
	});
}

function* walk(level: AstLevel): Generator<AstLevel> {
	yield level;

	for (const child of level.children) {
		if (child.type === 'a2o') {
			for (const collection of child.names) {
				yield* walk({
					collection,
					path: [...level.path, `${child.fieldKey}:${collection}`],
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
			yield* walk({
				collection: child.type === 'm2o' ? child.relation.related_collection! : child.relation.collection,
				path: [...level.path, child.fieldKey],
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
