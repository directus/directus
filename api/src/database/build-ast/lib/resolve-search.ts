import { NUMERIC_TYPES } from '@directus/constants';
import type { FieldOverview } from '@directus/types';
import { isIn, isValidUuid, parseNumericString } from '@directus/utils';
import type { BuildContext } from '../build-ast.js';
import { assertCaseResolves, resolveCases, type ResolvedCase } from './resolve-cases.js';

export interface ResolvedSearch {
	/** The original/raw search term (e.g. `draft`) */
	query: string;
	/** Fields to search (e.g. text fields, numeric if numeric value etc) */
	fields: {
		/** The field's schema info */
		field: FieldOverview;
		/** Indexes of the `cases` that grant this field. `[]` means unrestricted */
		guardedBy: number[];
	}[];
	/**
	 * The collection's read rules, including those for unrequested fields. The search reads every searchable field, so
	 * each must stay limited to the rows its rules allow. `[]` for full access.
	 */
	cases: ResolvedCase[];
}

/**
 * The fields a search reads: searchable, not concealed and, under item rules, allowed. Fields the search can never
 * match are skipped, though the render still checks that a number fits the column.
 */
export function resolveSearch(ctx: BuildContext, collection: string, query: string): ResolvedSearch {
	const access = ctx.rules ? resolveCases(ctx, collection, []) : null;
	const cases = access?.cases ?? [];

	const allowedFields = new Set((ctx.rules?.read.get(collection) ?? []).flatMap((row) => row.fields ?? []));
	const restricted = cases.length > 0 && !allowedFields.has('*');
	const isNumeric = parseNumericString(query) !== null;
	const isUuid = isValidUuid(query);
	const fields: ResolvedSearch['fields'] = [];

	for (const info of Object.values(ctx.schema.collections[collection]!.fields)) {
		if (info.searchable === false || info.special.includes('conceal')) continue;
		if (restricted && !allowedFields.has(info.field)) continue;

		const matchable =
			info.type === 'string' ||
			info.type === 'text' ||
			(isNumeric && isIn(info.type, NUMERIC_TYPES)) ||
			(isUuid && info.type === 'uuid');

		if (!matchable) continue;

		const guardedBy = (restricted && access?.caseMap[info.field]) || [];

		// A `{}` among the field's cases drops the whole condition, so none has to resolve
		if (!guardedBy.some((index) => Object.keys(cases[index]!.rule).length === 0)) {
			for (const index of guardedBy) assertCaseResolves(collection, cases[index]!);
		}

		fields.push({ field: info, guardedBy });
	}

	return { query, fields, cases };
}
