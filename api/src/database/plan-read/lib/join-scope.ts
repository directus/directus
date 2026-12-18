import type { ResolvedHop, ResolvedPath } from '../../build-ast/lib/resolve-path.js';
import { generateJoinAlias } from './generate-alias.js';
import type { ReadSource, ReadStatement } from './plan-statement.js';
import { planAllowedKeys } from './plan-where.js';

export interface ReadRef {
	table: string;
	column: string;
}

export interface ReadJoin {
	source: ReadSource;
	on: ReadJoinCondition[];
}

export type ReadJoinCondition =
	/** `cast` applies `castA2oPrimaryKey` to the right side, or to both */
	| { kind: 'columns'; left: ReadRef; right: ReadRef; cast: 'right' | 'both' | null }
	| { kind: 'value'; column: ReadRef; value: string }
	/** `key` is among the keys the statement reads */
	| { kind: 'readable'; key: ReadRef; statement: ReadStatement };

/**
 * The joins of one statement. A hop reached by the same path, limited to the same rows, is joined once, under the alias
 * of the first path that reached it.
 */
export interface JoinScope {
	source: ReadSource;
	joins: ReadJoin[];
	/** Keyed by the path up to the hop, and whether a join on it is limited */
	aliases: Map<string, ReadSource>;
	/** How many joins repeat rows (o2m, o2a) */
	toMany: number;
}

export function createJoinScope(source: ReadSource): JoinScope {
	return { source, joins: [], aliases: new Map(), toMany: 0 };
}

/** Joins the hops of a path and returns the alias of the table holding the leaf */
export function joinPath(scope: JoinScope, path: Pick<ResolvedPath, 'parts' | 'hops'>): string {
	return joinTables(scope, path).at(-1)!;
}

/** Joins the hops of a path and returns the alias of each table it passes, the statement's own first */
export function joinTables(scope: JoinScope, path: Pick<ResolvedPath, 'parts' | 'hops'>): string[] {
	const tables = [scope.source.alias];
	let limited = false;

	path.hops.forEach((hop, index) => {
		limited ||= isLimited(hop);
		tables.push(joinHop(scope, path.parts, index, hop, tables.at(-1)!, limited));
	});

	return tables;
}

/**
 * Joins a hop, or reuses its join. `limited` says whether it, or a join before it, is limited, so limited and unlimited
 * joins are never shared.
 */
function joinHop(
	scope: JoinScope,
	parts: string[],
	index: number,
	hop: ResolvedHop,
	parent: string,
	limited: boolean,
): string {
	const key = `${limited ? 'limited' : 'all'} ${parts.slice(0, index + 1).join('.')}`;
	const existing = scope.aliases.get(key);

	if (existing) return existing.alias;

	const source: ReadSource = {
		collection: hop.to,
		alias: generateJoinAlias(hop.from, parts.slice(index), hop.type, parts.slice(0, index).join('.'), limited),
	};

	const on = joinConditions(hop, parent, source.alias);

	if (isLimited(hop)) {
		const statement = planAllowedKeys({ collection: hop.to, key: hop.keyColumns[0]! }, hop.cases, {
			readable: source.alias,
		});

		on.push({ kind: 'readable', key: { table: source.alias, column: hop.keyColumns[0]! }, statement });
	}

	scope.aliases.set(key, source);
	scope.joins.push({ source, on });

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
					cast: null,
				},
			];
		case 'a2o':
			return [
				{ kind: 'value', column: { table: parent, column: hop.collectionField }, value: hop.to },
				{
					kind: 'columns',
					left: { table: parent, column: hop.fromKey },
					right: { table: alias, column: hop.toKey },
					cast: hop.textKey ? 'right' : 'both',
				},
			];
		case 'o2a':
			return [
				{ kind: 'value', column: { table: alias, column: hop.collectionField }, value: hop.from },
				{
					kind: 'columns',
					left: { table: alias, column: hop.toKey },
					right: { table: parent, column: hop.fromKey },
					cast: hop.textKey ? 'right' : 'both',
				},
			];
	}
}

/** Whether the hop reaches only some rows: it has cases, and none of them is `{}` */
function isLimited({ cases }: ResolvedHop): boolean {
	return cases.length > 0 && !cases.some(({ rule }) => Object.keys(rule).length === 0);
}
