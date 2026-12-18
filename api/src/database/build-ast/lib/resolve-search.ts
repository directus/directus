import { NUMERIC_TYPES } from '@directus/constants';
import type { FieldOverview } from '@directus/types';
import { isIn, isValidUuid, parseNumericString } from '@directus/utils';
import type { BuildContext } from '../build-ast.js';
import { getAllowedFields } from '../utils/get-allowed-fields.js';
import { assertCaseResolves, getGuardedBy, resolveCases, type ResolvedCase } from './resolve-cases.js';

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
	 * The collection's read rules, including those for unrequested fields. `[]` for full access.
	 */
	cases: ResolvedCase[];
}

/**
 * The fields a search reads: searchable, not concealed and allowed by the read rules, each guarded like a column. Fields
 * the search can never match are skipped, though the render still checks that a number fits the column.
 */
export function resolveSearch(ctx: BuildContext, collection: string, query: string): ResolvedSearch {
	const access = ctx.rules ? resolveCases(ctx, collection, []) : null;
	const cases = access?.cases ?? [];

	const allowed = getAllowedFields(ctx, collection);
	const isNumeric = parseNumericString(query) !== null;
	const isUuid = isValidUuid(query);
	const fields: ResolvedSearch['fields'] = [];

	for (const info of Object.values(ctx.schema.collections[collection]!.fields)) {
		if (info.searchable === false || info.special.includes('conceal')) continue;
		if (allowed && !allowed.has('*') && !allowed.has(info.field)) continue;

		const matchable =
			info.type === 'string' ||
			info.type === 'text' ||
			(isNumeric && isIn(info.type, NUMERIC_TYPES)) ||
			(isUuid && info.type === 'uuid');

		if (!matchable) continue;

		const granting = access ? getGuardedBy(access, collection, info.field) : [];

		// A row is only read through a rule, so when every rule grants the field, no row hides it. A field a `{}` rule
		// grants is unguarded too, so its other cases don't have to resolve.
		const guardedBy = new Set(granting).size === cases.length ? [] : granting;

		for (const index of guardedBy) assertCaseResolves(collection, cases[index]!);

		fields.push({ field: info, guardedBy });
	}

	return { query, fields, cases };
}
