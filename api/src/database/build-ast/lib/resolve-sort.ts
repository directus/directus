import { InvalidQueryError } from '@directus/errors';
import type { Query } from '@directus/types';
import { isEmpty } from 'lodash-es';
import { splitFieldPath } from '../../../utils/split-field-path.js';
import type { BuildContext } from '../build-ast.js';
import { isSortable } from '../utils/get-sort.js';
import { assertAllowedOnAllItems } from './resolve-cases.js';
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
	query: Pick<Query, 'alias' | 'aggregate' | 'group'>,
	nodePath: string,
	sortAliases: Record<string, string>,
): ResolvedSort[] {
	const isAggregated = !!query.group || !isEmpty(query.aggregate);

	return sort.map((written) => {
		const order = written.startsWith('-') ? 'desc' : 'asc';
		const raw = order === 'desc' ? written.slice(1) : written;
		const parts = splitFieldPath(raw);

		if (query.aggregate && parts[0]! in query.aggregate) return { raw, order, path: null };

		const fieldParts = parts.length === 1 ? [query.alias?.[parts[0]!] ?? sortAliases[parts[0]!] ?? parts[0]!] : parts;

		const path = resolvePath(ctx, collection, fieldParts, 'user', nodePath, 'column');

		// A relational count sorts by its subquery, and a relational alias has resolved to the related primary key
		if (path.fn?.kind !== 'relationalCount' && !isSortable(path.field)) {
			throw new InvalidQueryError({ reason: `Field "${raw}" can't be sorted against` });
		}

		if (!isAggregated) assertAllowedOnAllItems(ctx, collection, path, nodePath);

		return { raw, order, path };
	});
}
