import type { ResolvedHop, ResolvedPath } from '../../build-ast/lib/resolve-path.js';
import { generateJoinAlias } from './generate-alias.js';
import type { ReadSource } from './plan-statement.js';

export interface ReadRef {
	table: string;
	column: string;
}

export interface ReadJoin {
	source: ReadSource;
	on: ReadJoinCondition[];
}

export type ReadJoinCondition =
	/** `cast` applies `castA2oPrimaryKey` to the right side */
	{ kind: 'columns'; left: ReadRef; right: ReadRef; cast: boolean } | { kind: 'value'; column: ReadRef; value: string };

/**
 * The joins of one statement. A hop reached by the same path is joined once, under the alias of the first path that
 * reached it.
 */
export interface JoinScope {
	source: ReadSource;
	joins: ReadJoin[];
	/** Keyed by the path up to the hop */
	aliases: Map<string, ReadSource>;
	/** How many joins repeat rows (o2m, o2a) */
	toMany: number;
}

export function createJoinScope(source: ReadSource): JoinScope {
	return { source, joins: [], aliases: new Map(), toMany: 0 };
}

/**
 * Joins the hops of a path and returns the alias of the table holding the leaf. The leaf join is added too, though
 * nothing reads it.
 */
export function joinPath(
	scope: JoinScope,
	path: Pick<ResolvedPath, 'parts' | 'hops'> & { leafJoin?: ResolvedHop | null },
): string {
	let table = scope.source.alias;

	path.hops.forEach((hop, index) => {
		table = joinHop(scope, path.parts, index, hop, table);
	});

	if (path.leafJoin) joinHop(scope, path.parts, path.hops.length, path.leafJoin, table);

	return table;
}

function joinHop(scope: JoinScope, parts: string[], index: number, hop: ResolvedHop, parent: string): string {
	const key = parts.slice(0, index + 1).join('.');
	const existing = scope.aliases.get(key);

	if (existing) return existing.alias;

	const source: ReadSource = {
		collection: hop.to,
		alias: generateJoinAlias(hop.from, parts.slice(index), hop.type, parts.slice(0, index).join('.')),
	};

	scope.aliases.set(key, source);
	scope.joins.push({ source, on: joinConditions(hop, parent, source.alias) });

	if (hop.type === 'o2m' || hop.type === 'o2a') scope.toMany++;

	return source.alias;
}

function joinConditions(hop: ResolvedHop, parent: string, alias: string): ReadJoinCondition[] {
	switch (hop.type) {
		case 'm2o':
		case 'o2m':
			return [
				{
					kind: 'columns',
					left: { table: parent, column: hop.fromKey },
					right: { table: alias, column: hop.toKey },
					cast: false,
				},
			];
		case 'a2o':
			return [
				{ kind: 'value', column: { table: parent, column: hop.collectionField! }, value: hop.to },
				{
					kind: 'columns',
					left: { table: parent, column: hop.fromKey },
					right: { table: alias, column: hop.toKey },
					cast: true,
				},
			];
		case 'o2a':
			return [
				{ kind: 'value', column: { table: alias, column: hop.collectionField! }, value: hop.from },
				{
					kind: 'columns',
					left: { table: alias, column: hop.toKey },
					right: { table: parent, column: hop.fromKey },
					cast: true,
				},
			];
	}
}
