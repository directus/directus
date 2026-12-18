import { createDirectus, createItems, readItems, rest, staticToken } from '@directus/sdk';
import { database, port } from '@utils/constants.js';
import { useSnapshot } from '@utils/use-snapshot.js';
import { expect, test } from 'vitest';
import type { Fields, Schema } from './schema.js';
import { snapshot } from './snapshot.js';

const api = createDirectus<Schema>(`http://localhost:${port}`).with(rest()).with(staticToken('admin'));
const { collections } = await useSnapshot<Schema>(api, snapshot);

type Field = keyof Omit<Fields, 'id'> | 'hash';

/** The operator groups a field type supports, mirroring `getFilterOperatorsForType`. */
const COMPARISON = ['eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'between', 'nbetween', 'null', 'nnull', 'in', 'nin'];
const TEXT = ['contains', 'ncontains', 'icontains', 'nicontains', 'starts_with', 'nstarts_with', 'istarts_with', 'nistarts_with', 'ends_with', 'nends_with', 'iends_with', 'niends_with', 'eq', 'neq', 'ieq', 'nieq', 'empty', 'nempty', 'null', 'nnull', 'in', 'nin']; // prettier-ignore
const EXISTENCE = ['empty', 'nempty', 'null', 'nnull'];
const EQUALITY = ['eq', 'neq', 'null', 'nnull', 'in', 'nin'];

const FIELDS: { field: Field; operators: string[]; low: unknown; high: unknown; generated?: boolean }[] = [
	// `uuid` carries the `uuid` special, so the row left blank still gets a generated value
	{ field: 'uuid', operators: EQUALITY, low: crypto.randomUUID(), high: crypto.randomUUID(), generated: true },
	{ field: 'boolean', operators: ['eq', 'neq', 'null', 'nnull'], low: false, high: true },
	{ field: 'integer', operators: COMPARISON, low: 1, high: 2 },
	{ field: 'big_integer', operators: COMPARISON, low: 1000000000000, high: 2000000000000 },
	{ field: 'float', operators: COMPARISON, low: 1.5, high: 2.5 },
	{ field: 'decimal', operators: COMPARISON, low: 1.5, high: 2.5 },
	{ field: 'date', operators: COMPARISON, low: '2020-01-01', high: '2021-01-01' },
	// TODO: fix in directus, see https://github.com/directus/directus/issues/28255
	...(database !== 'oracle'
		? [
				{ field: 'time' as Field, operators: COMPARISON, low: '01:00:00', high: '02:00:00' },
				{ field: 'string' as Field, operators: TEXT, low: 'aaa-alpha', high: 'bbb-beta' },
				{ field: 'text' as Field, operators: TEXT, low: 'aaa-alpha', high: 'bbb-beta' },
				// A hash is not readable back, so only its presence can be filtered on
				{ field: 'hash' as Field, operators: EXISTENCE, low: 'aaa-alpha', high: 'bbb-beta' },
			]
		: []),
	{ field: 'date_time', operators: COMPARISON, low: '2020-01-01T01:00:00', high: '2021-01-01T01:00:00' },
	{ field: 'timestamp', operators: COMPARISON, low: '2020-01-01T01:00:00Z', high: '2021-01-01T01:00:00Z' },
];

const [low, high, blank] = await api.request(
	createItems(collections.fields, [
		Object.fromEntries(FIELDS.map(({ field, low }) => [field, low])),
		Object.fromEntries(FIELDS.map(({ field, high }) => [field, high])),
		{},
	] as any),
);

const scope = [low!.id, high!.id, blank!.id];

/** Values as the database returned them, so that filters compare against normalized values. */
const stored = Object.fromEntries(
	FIELDS.map(({ field }) => [field, { low: (low as any)[field], high: (high as any)[field] }]),
) as Record<Field, { low: unknown; high: unknown }>;

async function matches(field: Field, condition: Record<string, unknown>) {
	const result = await api.request(
		readItems(collections.fields, {
			filter: { _and: [{ id: { _in: scope } }, { [field]: condition }] } as any,
			fields: ['id'],
			sort: ['id'],
		}),
	);

	return result.map((item) => item.id);
}

/** A negated operator returns every row its positive form doesn't, including rows where the field is NULL */
const NEGATED: Record<string, string> = {
	neq: 'eq',
	nieq: 'ieq',
	nbetween: 'between',
	nin: 'in',
	ncontains: 'contains',
	nicontains: 'icontains',
	nstarts_with: 'starts_with',
	nistarts_with: 'istarts_with',
	nends_with: 'ends_with',
	niends_with: 'iends_with',
};

/** Every operator maps to the rows it must select out of [low, high, blank]. */
function expectation(
	field: Field,
	operator: string,
	generated = false,
): { condition: Record<string, unknown>; expected: unknown[] } {
	const positive = NEGATED[operator];

	if (positive) {
		const { condition, expected } = expectation(field, positive, generated);

		return {
			condition: { [`_${operator}`]: Object.values(condition)[0] },
			expected: scope.filter((id) => !expected.includes(id)),
		};
	}

	const { low: l, high: h } = stored[field];

	// A generated field is never blank, so it falls on the "has a value" side of every check
	const blanks = generated ? [] : [blank!.id];
	const filled = generated ? [low!.id, high!.id, blank!.id] : [low!.id, high!.id];

	switch (operator) {
		case 'eq':
			return { condition: { _eq: l }, expected: [low!.id] };
		case 'ieq':
			return { condition: { _ieq: 'AAA-Alpha' }, expected: [low!.id] };
		case 'lt':
			return { condition: { _lt: h }, expected: [low!.id] };
		case 'lte':
			return { condition: { _lte: l }, expected: [low!.id] };
		case 'gt':
			return { condition: { _gt: l }, expected: [high!.id] };
		case 'gte':
			return { condition: { _gte: h }, expected: [high!.id] };
		case 'between':
			return { condition: { _between: [l, h] }, expected: [low!.id, high!.id] };
		case 'in':
			return { condition: { _in: [l] }, expected: [low!.id] };
		case 'null':
			return { condition: { _null: true }, expected: blanks };
		case 'nnull':
			return { condition: { _nnull: true }, expected: filled };
		case 'empty':
			return { condition: { _empty: true }, expected: blanks };
		case 'nempty':
			return { condition: { _nempty: true }, expected: filled };
		case 'contains':
			return { condition: { _contains: 'alpha' }, expected: [low!.id] };
		case 'icontains':
			return { condition: { _icontains: 'ALPHA' }, expected: [low!.id] };
		case 'starts_with':
			return { condition: { _starts_with: 'aaa' }, expected: [low!.id] };
		case 'istarts_with':
			return { condition: { _istarts_with: 'AAA' }, expected: [low!.id] };
		case 'ends_with':
			return { condition: { _ends_with: 'alpha' }, expected: [low!.id] };
		case 'iends_with':
			return { condition: { _iends_with: 'ALPHA' }, expected: [low!.id] };
		default:
			throw new Error(`No expectation defined for operator ${operator}`);
	}
}

for (const { field, operators, generated } of FIELDS) {
	for (const operator of operators) {
		test(`_${operator} on a ${field} field`, async () => {
			const { condition, expected } = expectation(field, operator, generated);

			expect(await matches(field, condition)).toEqual(expected);
		});
	}
}
