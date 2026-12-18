/** The operators a condition on a field needs once `_not` and the case insensitive flag exist (see README) */
export const PLAN_OPERATORS = [
	'_eq',
	'_lt',
	'_lte',
	'_gt',
	'_gte',
	'_in',
	'_between',
	'_null',
	'_empty',
	'_contains',
	'_starts_with',
	'_ends_with',
	'_intersects',
	'_intersects_bbox',
] as const;

export type PlanOperator = (typeof PLAN_OPERATORS)[number];

/** `_json` is kept as is until it becomes a path into the JSON field (Phase 3 of FILTER-PLAN.md) */
export type ConditionOperator = PlanOperator | '_json';

export interface MappedOperator {
	operator: ConditionOperator;
	/** Whether both sides are compared in lower case */
	insensitive: boolean;
	/** Whether the condition is wrapped in `_not` */
	negated: boolean;
	/** `null` for `_null` and `_empty`, which take no value */
	value: unknown;
}

const NEGATED: Record<string, string> = {
	_neq: '_eq',
	_nieq: '_ieq',
	_nin: '_in',
	_nbetween: '_between',
	_nnull: '_null',
	_nempty: '_empty',
	_ncontains: '_contains',
	_nicontains: '_icontains',
	_nstarts_with: '_starts_with',
	_nistarts_with: '_istarts_with',
	_nends_with: '_ends_with',
	_niends_with: '_iends_with',
	_nintersects: '_intersects',
	_nintersects_bbox: '_intersects_bbox',
};

const INSENSITIVE: Record<string, PlanOperator> = {
	_ieq: '_eq',
	_icontains: '_contains',
	_istarts_with: '_starts_with',
	_iends_with: '_ends_with',
};

/**
 * Maps a query operator onto a plan operator, following the README's mapping rules. Expects an operator
 * `validateOperator` has accepted.
 */
export function mapOperator(operator: string, value: unknown): MappedOperator {
	if (operator === '_json') return { operator, insensitive: false, negated: false, value };

	let mapped = operator;
	let negated = false;
	let insensitive = false;

	if (mapped in NEGATED) {
		mapped = NEGATED[mapped]!;
		negated = true;
	}

	if (mapped in INSENSITIVE) {
		mapped = INSENSITIVE[mapped]!;
		insensitive = true;
	}

	if (mapped === '_null' || mapped === '_empty') {
		return { operator: mapped, insensitive: false, negated: value === false ? !negated : negated, value: null };
	}

	// `= NULL` never matches in SQL
	if (mapped === '_eq' && value === null) return { operator: '_null', insensitive: false, negated, value: null };

	if (!(PLAN_OPERATORS as readonly string[]).includes(mapped)) {
		throw new Error(`Unexpected filter operator "${operator}"`);
	}

	return { operator: mapped as PlanOperator, insensitive, negated, value };
}

/**
 * The query operator a mapped condition stands for, e.g. `_nicontains` for a negated, case insensitive `_contains`.
 * Lets the SQL stay as it is until rendering handles `_not` itself.
 */
export function toQueryOperator({ operator, insensitive, negated }: Omit<MappedOperator, 'value'>): string {
	const base = insensitive ? `_i${operator.slice(1)}` : operator;
	return negated ? `_n${base.slice(1)}` : base;
}
