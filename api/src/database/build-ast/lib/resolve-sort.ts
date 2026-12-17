import type { Query } from '@directus/types';
import { splitFieldPath } from '../../../utils/split-field-path.js';
import type { BuildContext } from '../build-ast.js';
import { type ResolvedPath, resolvePath } from './resolve-path.js';

export interface ResolvedSort {
	/** The original/raw sort expression without its `-`, alias included (e.g. `date_created`) */
	raw: string;
	/** The direction, `desc` when the sort starts with `-` */
	order: 'asc' | 'desc';
	/** The resolved field path, or `null` when sorting by an aggregate (e.g. `count`, `sum.rating`) */
	path: ResolvedPath | null;
}

export function resolveSort(
	ctx: BuildContext,
	collection: string,
	sort: string[],
	query: Pick<Query, 'alias' | 'aggregate'>,
	nodePath: string,
	sortAliases: Record<string, string>,
): ResolvedSort[] {
	return sort.map((written) => {
		const order = written.startsWith('-') ? 'desc' : 'asc';
		const raw = order === 'desc' ? written.slice(1) : written;
		const parts = splitFieldPath(raw);

		if (query.aggregate && parts[0]! in query.aggregate) return { raw, order, path: null };

		if (parts.length === 1) {
			const field = query.alias?.[parts[0]!] ?? sortAliases[parts[0]!] ?? parts[0]!;
			return { raw, order, path: resolvePath(ctx, collection, [field], 'user', nodePath, 'column') };
		}

		return { raw, order, path: resolvePath(ctx, collection, parts, 'user', nodePath, 'column') };
	});
}
