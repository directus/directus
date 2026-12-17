import type { Query } from '@directus/types';
import { splitFieldPath } from '../../../utils/split-field-path.js';
import type { BuildContext } from '../build-ast.js';
import { type ResolvedPath, resolvePath } from './resolve-path.js';

export interface ResolvedSort {
	/** The original/raw sort expression, `-` and alias included (e.g. `-date_created`) */
	raw: string;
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
	return sort.map((raw) => {
		const parts = splitFieldPath(raw.startsWith('-') ? raw.slice(1) : raw);

		if (query.aggregate && parts[0]! in query.aggregate) return { raw, path: null };

		if (parts.length === 1) {
			const field = query.alias?.[parts[0]!] ?? sortAliases[parts[0]!] ?? parts[0]!;
			return { raw, path: resolvePath(ctx, collection, [field], 'user', nodePath, 'column') };
		}

		return { raw, path: resolvePath(ctx, collection, parts, 'user', nodePath, 'column') };
	});
}
