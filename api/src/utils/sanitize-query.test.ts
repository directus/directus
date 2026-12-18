import { DEFAULTS, type Env, useEnv } from '@directus/env';
import { InvalidQueryError } from '@directus/errors';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fetchDynamicVariableData } from '../permissions/utils/fetch-dynamic-variable-data.js';
import { mockEnv } from '../test-utils/env.js';
import { sanitizeQuery } from './sanitize-query.js';

// This is required because logger uses global env which is imported before the tests run. Can be
// reduce to just mock the file when logger is also using useLogger everywhere @TODO
vi.mock('@directus/env', async () => {
	const { mockUseEnv } = await import('../test-utils/env.js');
	return mockUseEnv();
});

vi.mock('../database/index.js');
vi.mock('../database/helpers/index.js');
vi.mock('../permissions/lib/fetch-policies.js');
vi.mock('../permissions/utils/fetch-dynamic-variable-data.js');

// Some cases below stub only the keys they exercise, to cover the fallbacks for the rest. `Env`
// models a fully built env, so it can't describe them.
const envWith = (values: Record<string, unknown>) => values as Env;

beforeEach(() => {
	vi.mocked(useEnv).mockReturnValue(mockEnv({}));
});

afterEach(() => {
	vi.clearAllMocks();
});

describe('limit', () => {
	test.each([-1, 0, 100])('should accept number %i', async (limit) => {
		const sanitizedQuery = await sanitizeQuery({ limit }, null as any);

		expect(sanitizedQuery.limit).toBe(limit);
	});

	test('should accept string 1', async () => {
		const limit = '1';

		const sanitizedQuery = await sanitizeQuery({ limit }, null as any);

		expect(sanitizedQuery.limit).toBe(1);
	});
});

describe('max limit', () => {
	test('should replace -1', async () => {
		vi.mocked(useEnv).mockReturnValue(mockEnv({ QUERY_LIMIT_MAX: 100 }));

		const sanitizedQuery = await sanitizeQuery({ limit: -1 }, null as any);

		expect(sanitizedQuery.limit).toBe(100);
	});

	test.each([1, 25, 150])('should accept number %i', async (limit) => {
		vi.mocked(useEnv).mockReturnValue(mockEnv({ QUERY_LIMIT_MAX: 100 }));

		const sanitizedQuery = await sanitizeQuery({ limit }, null as any);

		expect(sanitizedQuery.limit).toBe(limit);
	});

	test('should apply max if no limit passed in request', async () => {
		vi.mocked(useEnv).mockReturnValue(mockEnv({ QUERY_LIMIT_DEFAULT: 100, QUERY_LIMIT_MAX: 1000 }));

		const sanitizedQuery = await sanitizeQuery({}, null as any);

		expect(sanitizedQuery.limit).toBe(100);
	});

	test('should apply lower value if no limit passed in request', async () => {
		vi.mocked(useEnv).mockReturnValue(mockEnv({ QUERY_LIMIT_MAX: 100, QUERY_LIMIT_DEFAULT: 25 }));

		const sanitizedQuery = await sanitizeQuery({}, null as any);

		expect(sanitizedQuery.limit).toBe(25);
	});

	test('should apply limit from request if no max defined', async () => {
		const sanitizedQuery = await sanitizeQuery({ limit: 150 }, null as any);

		expect(sanitizedQuery.limit).toBe(150);
	});

	test('should apply limit from request if max is unlimited', async () => {
		vi.mocked(useEnv).mockReturnValue(mockEnv({ QUERY_LIMIT_MAX: -1 }));

		const sanitizedQuery = await sanitizeQuery({ limit: 150 }, null as any);

		expect(sanitizedQuery.limit).toBe(150);
	});
});

describe('fields', () => {
	test.each([undefined, '', null])('should return undefined for  %s', async (value) => {
		const sanitizedQuery = await sanitizeQuery({ fields: value }, null as any);

		expect(sanitizedQuery.fields).toBeUndefined();
	});

	test('should accept valid value', async () => {
		const fields = ['field_a', 'field_b'];

		const sanitizedQuery = await sanitizeQuery({ fields }, null as any);

		expect(sanitizedQuery.fields).toEqual(['field_a', 'field_b']);
	});

	test('should split as csv when it is a string', async () => {
		const fields = 'field_a,field_b';

		const sanitizedQuery = await sanitizeQuery({ fields }, null as any);

		expect(sanitizedQuery.fields).toEqual(['field_a', 'field_b']);
	});

	test('should split as nested csv when it is an array', async () => {
		const fields = ['field_a,field_b', 'field_c'];

		const sanitizedQuery = await sanitizeQuery({ fields }, null as any);

		expect(sanitizedQuery.fields).toEqual(['field_a', 'field_b', 'field_c']);
	});

	test.each([{}, 123])('should throw error for %s input', async (fields) => {
		await expect(sanitizeQuery({ fields }, null as any)).rejects.toThrowError(InvalidQueryError);
	});

	test.each([
		{ value: ['   field_a   '], type: 'array' },
		{ value: '   field_a   ', type: 'string' },
	])('should trim fields for $type', async ({ value: fields }) => {
		const sanitizedQuery = await sanitizeQuery({ fields }, null as any);

		expect(sanitizedQuery.fields).toEqual(['field_a']);
	});
});

describe('group', () => {
	test('should accept valid value', async () => {
		const groupBy = ['group_a', 'group_b'];

		const sanitizedQuery = await sanitizeQuery({ groupBy }, null as any);

		expect(sanitizedQuery.group).toEqual(['group_a', 'group_b']);
	});

	test('should split as csv when it is a string', async () => {
		const groupBy = 'group_a,group_b';

		const sanitizedQuery = await sanitizeQuery({ groupBy }, null as any);

		expect(sanitizedQuery.group).toEqual(['group_a', 'group_b']);
	});

	test('should split as nested csv when it is an array', async () => {
		const groupBy = ['group_a,group_b', 'group_c'];

		const sanitizedQuery = await sanitizeQuery({ groupBy }, null as any);

		expect(sanitizedQuery.group).toEqual(['group_a', 'group_b', 'group_c']);
	});

	test('should trim', async () => {
		const groupBy = ['   group_a   '];

		const sanitizedQuery = await sanitizeQuery({ groupBy }, null as any);

		expect(sanitizedQuery.group).toEqual(['group_a']);
	});

	test('should leave group out when it is empty', async () => {
		const sanitizedQuery = await sanitizeQuery({ groupBy: [] }, null as any);

		expect(sanitizedQuery).not.toHaveProperty('group');
	});
});

describe('aggregate', () => {
	test('should accept valid value', async () => {
		const aggregate = { count: '*' };

		const sanitizedQuery = await sanitizeQuery({ aggregate }, null as any);

		expect(sanitizedQuery.aggregate).toEqual({ count: ['*'] });
	});

	test('should parse as json when it is a string', async () => {
		const aggregate = '{ "count": "*" }';

		const sanitizedQuery = await sanitizeQuery({ aggregate }, null as any);

		expect(sanitizedQuery.aggregate).toEqual({ count: ['*'] });
	});

	test('should reject countAll', async () => {
		await expect(sanitizeQuery({ aggregate: { countAll: '*' } }, null as any)).rejects.toThrowError(
			'"countAll" aggregate is only supported in GraphQL',
		);
	});
});

describe('sort', () => {
	test('should accept valid value', async () => {
		const sort = ['field_a', 'field_b'];

		const sanitizedQuery = await sanitizeQuery({ sort }, null as any);

		expect(sanitizedQuery.sort).toEqual(['field_a', 'field_b']);
	});

	test('should split as csv when it is a string', async () => {
		const sort = 'field_a,field_b';

		const sanitizedQuery = await sanitizeQuery({ sort }, null as any);

		expect(sanitizedQuery.sort).toEqual(['field_a', 'field_b']);
	});

	test('should trim csv array results', async () => {
		const sort = 'field_a, field_b';

		const sanitizedQuery = await sanitizeQuery({ sort }, null as any);

		expect(sanitizedQuery.sort).toEqual(['field_a', 'field_b']);
	});
});

describe('filter', () => {
	test('should accept valid filter', async () => {
		const filter = { field_a: { _eq: 'test' } };

		const sanitizedQuery = await sanitizeQuery({ filter }, null as any);

		expect(sanitizedQuery.filter).toEqual({ field_a: { _eq: 'test' } });
	});

	test('should throw error on a field without a filter', async () => {
		const filter = { field_a: null };

		await expect(async () => await sanitizeQuery({ filter }, null as any)).rejects.toThrowError(
			`Invalid query. The filter for "field_a" can't be empty. Use "_null" instead.`,
		);
	});

	test('should leave logical operators where they are written', async () => {
		const filter = { author: { _or: [{ name: { _eq: 'a' } }, { name: { _eq: 'b' } }] } };

		await expect(sanitizeQuery({ filter }, null as any)).resolves.toEqual({ filter });
	});

	test('should refuse a logical operator holding something other than filters', async () => {
		await expect(sanitizeQuery({ filter: { _or: [null] } }, null as any)).rejects.toThrowError(
			'"_or" has to be an array of filters',
		);
	});

	test('should parse GeoJSON passed as a string and refuse invalid GeoJSON', async () => {
		const point = { type: 'Point', coordinates: [1, 2] };

		const sanitizedQuery = await sanitizeQuery(
			{ filter: { location: { _intersects: JSON.stringify(point) } } },
			null as any,
		);

		expect(sanitizedQuery.filter).toEqual({ location: { _intersects: point } });

		await expect(
			sanitizeQuery({ filter: { location: { _intersects: '{ not json' } } }, null as any),
		).rejects.toThrowError('"_intersects" has to be a valid GeoJSON object');
	});

	test('should let an error while fetching dynamic variables through', async () => {
		vi.mocked(fetchDynamicVariableData).mockRejectedValue(new Error('connection lost'));

		const filter = { owner: { _eq: '$CURRENT_USER.id' } };

		await expect(sanitizeQuery({ filter }, null as any, {} as any)).rejects.toThrowError('connection lost');
	});

	test('should parse as json when it is a string', async () => {
		const filter = '{ "field_a": { "_eq": "test" } }';

		const sanitizedQuery = await sanitizeQuery({ filter }, null as any);

		expect(sanitizedQuery.filter).toEqual({ field_a: { _eq: 'test' } });
	});

	test('should throw error on invalid json', async () => {
		const filter = '{ "field_a": }';

		await expect(async () => await sanitizeQuery({ filter }, null as any)).rejects.toThrowError(
			'Invalid query. Invalid JSON for filter object.',
		);
	});

	test('should process dynamic variables', async () => {
		const filter = { field_a: { _eq: '$CURRENT_USER.something' } };

		vi.mocked(fetchDynamicVariableData).mockResolvedValue({ $CURRENT_USER: { something: 'test' } });

		const sanitizedQuery = await sanitizeQuery({ filter }, null as any, {} as any);

		expect(sanitizedQuery.filter).toEqual({ field_a: { _eq: 'test' } });
	});

	test.each(['$CURRENT_USER', '$CURRENT_ROLE', '$CURRENT_ROLES', '$CURRENT_POLICIES'])(
		'rejects a %s path deeper than the max relational depth before fetching it',
		async (variable) => {
			vi.mocked(useEnv).mockReturnValue(envWith({ MAX_RELATIONAL_DEPTH: 3 }));

			const filter = { id: { _eq: `${variable}.role.users.role.id` } };

			await expect(sanitizeQuery({ filter }, null as any, {} as any)).rejects.toThrowError(
				'Invalid query. Max relational depth exceeded.',
			);

			expect(fetchDynamicVariableData).not.toHaveBeenCalled();
		},
	);

	test('fetches a dynamic variable path at the max relational depth', async () => {
		vi.mocked(useEnv).mockReturnValue(envWith({ MAX_RELATIONAL_DEPTH: 3 }));
		vi.mocked(fetchDynamicVariableData).mockResolvedValue({ $CURRENT_USER: { role: { users: [{ id: 'a' }] } } });

		const filter = { id: { _in: '$CURRENT_USER.role.users.id' } };

		await sanitizeQuery({ filter }, null as any, {} as any);

		expect(fetchDynamicVariableData).toHaveBeenCalledOnce();
	});

	test('should validate the filter with its specific reason', async () => {
		await expect(sanitizeQuery({ filter: { title: { _eq: '' } } }, null as any)).rejects.toThrowError(
			`You can't filter for an empty string in "_eq"`,
		);

		await expect(sanitizeQuery({ filter: { _and: { title: { _eq: 'a' } } } }, null as any)).rejects.toThrowError(
			'"_and" has to be an array of filters',
		);

		await expect(sanitizeQuery({ filter: { data: { _json: 'x' } } }, null as any)).rejects.toThrowError(
			'"_json" filter value must be an object',
		);
	});

	test('should treat {} as no filter, also in deep', async () => {
		const sanitizedQuery = await sanitizeQuery({ filter: {}, deep: { author: { _filter: {} } } }, null as any);

		expect(sanitizedQuery.filter).toEqual({});
		expect(sanitizedQuery.deep).toEqual({ author: { _filter: {} } });
	});

	test('should refuse an empty group inside the filter', async () => {
		await expect(sanitizeQuery({ filter: { _and: [{ _and: [] }] } }, null as any)).rejects.toThrowError(
			`"_and" can't be empty`,
		);
	});

	test('should validate a deep filter', async () => {
		const deep = { author: { _filter: { name: { _eq: '' } } } };

		await expect(sanitizeQuery({ deep }, null as any)).rejects.toThrowError(
			`You can't filter for an empty string in "_eq"`,
		);
	});

	test('should coerce query string values before validating them', async () => {
		const sanitizedQuery = await sanitizeQuery({ filter: { archived_at: { _null: 'true' } } }, null as any);

		expect(sanitizedQuery.filter).toEqual({ archived_at: { _null: true } });
	});

	test('should repair a list before validating it', async () => {
		const sanitizedQuery = await sanitizeQuery({ filter: { id: { _in: { 0: 1, 1: 2 } } } }, null as any);

		expect(sanitizedQuery.filter).toEqual({ id: { _in: [1, 2] } });
	});

	test('should accept a dynamic variable where a boolean is expected', async () => {
		vi.mocked(fetchDynamicVariableData).mockResolvedValue({ $CURRENT_USER: { flag: true } });

		const filter = { archived_at: { _null: '$CURRENT_USER.flag' } };
		const sanitizedQuery = await sanitizeQuery({ filter }, null as any, {} as any);

		expect(sanitizedQuery.filter).toEqual({ archived_at: { _null: true } });
	});

	test('should not coerce the values of dynamic variables', async () => {
		vi.mocked(fetchDynamicVariableData).mockResolvedValue({ $CURRENT_USER: { nickname: 'null' } });

		const filter = { title: { _eq: '$CURRENT_USER.nickname' } };
		const sanitizedQuery = await sanitizeQuery({ filter }, null as any, {} as any);

		expect(sanitizedQuery.filter).toEqual({ title: { _eq: 'null' } });
	});
});

describe('query limits', () => {
	/** A filter with `count` leaves, so `count + 1` nodes including the root object */
	function filterWithLeaves(count: number) {
		return Object.fromEntries(Array.from({ length: count }, (_, index) => [`field_${index}`, 'x']));
	}

	/** A filter nested `depth` containers deep, built iteratively so the helper survives any depth */
	function filterOfDepth(depth: number): Record<string, any> {
		let filter: Record<string, any> = { _eq: 'x' };

		for (let level = 1; level < depth; level++) {
			filter = { a: filter };
		}

		return filter;
	}

	/** A `deep` value with `levels` nested relations, carrying `subQuery` at the innermost level */
	function deepOfDepth(levels: number, subQuery: Record<string, any>): Record<string, any> {
		return levels <= 0 ? subQuery : { [`relation_${levels}`]: deepOfDepth(levels - 1, subQuery) };
	}

	describe('filter nodes', () => {
		test('should accept a filter at the node limit', async () => {
			vi.mocked(useEnv).mockReturnValue(envWith({ QUERY_FILTER_MAX_NODES: 6 }));

			const sanitizedQuery = await sanitizeQuery({ filter: filterWithLeaves(5) }, null as any);

			expect(sanitizedQuery.filter).toEqual({
				_and: [
					{ field_0: { _eq: 'x' } },
					{ field_1: { _eq: 'x' } },
					{ field_2: { _eq: 'x' } },
					{ field_3: { _eq: 'x' } },
					{ field_4: { _eq: 'x' } },
				],
			});
		});

		test('should reject a filter one node over the limit', async () => {
			vi.mocked(useEnv).mockReturnValue(envWith({ QUERY_FILTER_MAX_NODES: 5 }));

			await expect(sanitizeQuery({ filter: filterWithLeaves(5) }, null as any)).rejects.toThrowError(InvalidQueryError);
		});
	});

	describe('filter depth', () => {
		test('should accept a filter at the depth limit', async () => {
			vi.mocked(useEnv).mockReturnValue(envWith({ QUERY_FILTER_MAX_DEPTH: 5 }));

			const sanitizedQuery = await sanitizeQuery({ filter: filterOfDepth(5) }, null as any);

			expect(sanitizedQuery.filter).toEqual({ a: { a: { a: { a: { _eq: 'x' } } } } });
		});

		test('should reject a filter one level over the depth limit', async () => {
			vi.mocked(useEnv).mockReturnValue(envWith({ QUERY_FILTER_MAX_DEPTH: 5 }));

			await expect(sanitizeQuery({ filter: filterOfDepth(6) }, null as any)).rejects.toThrowError(InvalidQueryError);
		});

		test('should reject a filter deeper than the call stack without overflowing', async () => {
			await expect(sanitizeQuery({ filter: filterOfDepth(50_000) }, null as any)).rejects.toThrowError(
				InvalidQueryError,
			);
		});
	});

	describe('deep depth', () => {
		test('should accept `deep` at the depth limit', async () => {
			vi.mocked(useEnv).mockReturnValue(envWith({ QUERY_FILTER_MAX_DEPTH: 3 }));

			const sanitizedQuery = await sanitizeQuery({ deep: deepOfDepth(3, { _limit: 1 }) }, null as any);

			expect(sanitizedQuery.deep).toEqual(deepOfDepth(3, { _limit: 1 }));
		});

		test('should reject `deep` one level over the depth limit', async () => {
			vi.mocked(useEnv).mockReturnValue(envWith({ QUERY_FILTER_MAX_DEPTH: 3 }));

			await expect(sanitizeQuery({ deep: deepOfDepth(4, { _limit: 1 }) }, null as any)).rejects.toThrowError(
				InvalidQueryError,
			);
		});
	});

	// `sanitizeDeep` recurses back into `sanitizeQuery` for every nested `_filter`, so a per-call
	// allowance would let nesting multiply the work one request can cause.
	describe('shared allowance across `deep`', () => {
		test('should share the node allowance across `deep` levels', async () => {
			// 11 nodes, so the per-filter cost dominates walking `deep` itself
			const filter = filterWithLeaves(10);

			// One level costs 13 nodes, five cost 65
			const oneLevel = { relation_1: { _filter: filter } };

			const fiveLevels = {
				relation_1: {
					_filter: filter,
					relation_2: {
						_filter: filter,
						relation_3: {
							_filter: filter,
							relation_4: { _filter: filter, relation_5: { _filter: filter } },
						},
					},
				},
			};

			vi.mocked(useEnv).mockReturnValue(envWith({ QUERY_FILTER_MAX_NODES: 20 }));
			await expect(sanitizeQuery({ deep: oneLevel }, null as any)).resolves.toBeDefined();

			// Five copies that each fit on their own: a per-call allowance would admit this
			vi.mocked(useEnv).mockReturnValue(envWith({ QUERY_FILTER_MAX_NODES: 20 }));
			await expect(sanitizeQuery({ deep: fiveLevels }, null as any)).rejects.toThrowError(InvalidQueryError);

			// Enough for all five, confirming nothing else rejected it
			vi.mocked(useEnv).mockReturnValue(envWith({ QUERY_FILTER_MAX_NODES: 100 }));
			await expect(sanitizeQuery({ deep: fiveLevels }, null as any)).resolves.toBeDefined();
		});
	});

	test('should leave a relational query within the shipped limits untouched', async () => {
		vi.mocked(useEnv).mockReturnValue(envWith(DEFAULTS));

		const filter = { author: { role: { name: { _eq: 'admin' } } } };
		const deep = { translations: { _filter: filter, _limit: 10 } };

		const sanitizedQuery = await sanitizeQuery({ filter, deep }, null as any);

		expect(sanitizedQuery.filter).toEqual(filter);
		expect(sanitizedQuery.deep).toEqual({ translations: { _filter: filter, _limit: 10 } });
	});

	// The app's filter builder wraps every relational level in an `_and` group. Counting the
	// group's array as a level takes this to depth 33, rejecting it under the shipped limits.
	test('should accept a fully grouped relational filter at the shipped limits', async () => {
		vi.mocked(useEnv).mockReturnValue(envWith(DEFAULTS));

		let filter: Record<string, any> = { _and: [{ name: { _eq: 'admin' } }] };

		for (let level = 0; level < 10; level++) {
			filter = { _and: [{ [`rel_${level}`]: filter }] };
		}

		await expect(sanitizeQuery({ filter }, null as any)).resolves.toBeDefined();
	});
});

describe('offset', () => {
	test('should accept number 1', async () => {
		const offset = 1;

		const sanitizedQuery = await sanitizeQuery({ offset }, null as any);

		expect(sanitizedQuery.offset).toBe(1);
	});

	test('should accept string 1', async () => {
		const offset = '1';

		const sanitizedQuery = await sanitizeQuery({ offset }, null as any);

		expect(sanitizedQuery.offset).toBe(1);
	});

	test('should accept zero #18370', async () => {
		const offset = 0;

		const sanitizedQuery = await sanitizeQuery({ offset }, null as any);

		expect(sanitizedQuery.offset).toBe(0);
	});

	test('should accept string zero #18370', async () => {
		const offset = '0';

		const sanitizedQuery = await sanitizeQuery({ offset }, null as any);

		expect(sanitizedQuery.offset).toBe(0);
	});
});

describe('page', () => {
	test('should accept number 1', async () => {
		const page = 1;

		const sanitizedQuery = await sanitizeQuery({ page }, null as any);

		expect(sanitizedQuery.page).toBe(1);
	});

	test('should accept string 1', async () => {
		const page = '1';

		const sanitizedQuery = await sanitizeQuery({ page }, null as any);

		expect(sanitizedQuery.page).toBe(1);
	});

	test('should ignore zero', async () => {
		const page = 0;

		const sanitizedQuery = await sanitizeQuery({ page }, null as any);

		expect(sanitizedQuery.page).toBeUndefined();
	});
});

describe('meta', () => {
	test.each([
		{ input: '*', expected: ['total_count', 'filter_count'] },
		{ input: 'total_count', expected: ['total_count'] },
		{ input: 'total_count,filter_count', expected: ['total_count', 'filter_count'] },
		{ input: ['total_count', 'filter_count'], expected: ['total_count', 'filter_count'] },
	])('should accept $input', async ({ input, expected }) => {
		const sanitizedQuery = (await sanitizeQuery({ meta: input }, null as any)) as any;

		expect(sanitizedQuery.meta).toEqual(expected);
	});
});

describe('search', () => {
	test('should accept valid value', async () => {
		const search = 'test';

		const sanitizedQuery = await sanitizeQuery({ search }, null as any);

		expect(sanitizedQuery.search).toBe('test');
	});

	test('should ignore non-string', async () => {
		const search = ['test'];

		const sanitizedQuery = await sanitizeQuery({ search }, null as any);

		expect(sanitizedQuery.search).toBeUndefined();
	});

	test('should trim leading and trailing spaces', async () => {
		const sanitizedQuery = await sanitizeQuery({ search: '  glaglagla !  ' }, null as any);

		expect(sanitizedQuery.search).toBe('glaglagla !');
	});

	test('should still allow for a whitespace-only search', async () => {
		const sanitizedQuery = await sanitizeQuery({ search: '   ' }, null as any);

		expect(sanitizedQuery.search).toBe('   ');
	});
});

describe('export', () => {
	test('should accept valid value', async () => {
		const format = 'json';

		const sanitizedQuery = await sanitizeQuery({ export: format }, null as any);

		expect(sanitizedQuery.export).toBe('json');
	});
});

describe('deep', () => {
	test('should accept valid value', async () => {
		const deep = { deep: { relational_field: { _sort: ['name'] } } };

		const sanitizedQuery = await sanitizeQuery({ deep }, null as any);

		expect(sanitizedQuery.deep).toEqual({ deep: { relational_field: { _sort: ['name'] } } });
	});

	test('should parse as json when it is a string', async () => {
		const deep = { deep: { relational_field: { _sort: ['name'] } } };

		const sanitizedQuery = await sanitizeQuery({ deep }, null as any);

		expect(sanitizedQuery.deep).toEqual({ deep: { relational_field: { _sort: ['name'] } } });
	});

	test('should ignore non-underscore-prefixed queries', async () => {
		const deep = { deep: { relational_field_a: { _sort: ['name'] }, relational_field_b: { sort: ['name'] } } };

		const sanitizedQuery = await sanitizeQuery({ deep }, null as any);

		expect(sanitizedQuery.deep).toEqual({ deep: { relational_field_a: { _sort: ['name'] } } });
	});

	test('should work in combination with query limit', async () => {
		vi.mocked(useEnv).mockReturnValue(mockEnv({ QUERY_LIMIT_DEFAULT: 100, QUERY_LIMIT_MAX: 1000 }));

		const deep = { deep: { relational_field_a: { _sort: ['name'] } } };

		const sanitizedQuery = await sanitizeQuery({ deep }, null as any);

		expect(sanitizedQuery.deep).toEqual({ deep: { relational_field_a: { _limit: 100, _sort: ['name'] } } });
	});

	test('should convert nested filters with dynamic variables to corresponding values', async () => {
		const deep = {
			deep: {
				relational_field: {
					_filter: { name: { _eq: '$CURRENT_USER.something' } },
				},
			},
		};

		vi.mocked(fetchDynamicVariableData).mockResolvedValue({ $CURRENT_USER: { something: 'test' } });

		const sanitizedQuery = await sanitizeQuery({ deep }, null as any, {} as any);

		expect(sanitizedQuery.deep).toEqual({
			deep: {
				relational_field: {
					_filter: { name: { _eq: 'test' } },
				},
			},
		});
	});

	// Regression tests for GHSA-gwvv-rr68-cmv6: a `deep` key that names an inherited builtin (e.g.
	// `toString`) must not be walked into while building the query object, as that corrupts a shared
	// prototype and crashes the process. These keys bypass the classic
	// `__proto__`/`constructor`/`prototype` blocklists, so the fix contains the write on a plain
	// object instead of touching the builtin.
	describe('prototype pollution (GHSA-gwvv-rr68-cmv6)', () => {
		test.each([
			'{"toString":{"call":{"_limit":1}}}',
			'{"hasOwnProperty":{"x":{"_limit":1}}}',
			'{"valueOf":{"x":{"_limit":1}}}',
			'{"isPrototypeOf":{"x":{"_limit":1}}}',
			'{"constructor":{"x":{"_limit":1}}}',
			'{"__proto__":{"polluted":{"_limit":1}}}',
		])('should not corrupt a builtin when deep string names one: %s', async (deep) => {
			const original = Object.prototype.toString.call;

			// Must not throw and, crucially, must not mutate the shared builtin
			await expect(sanitizeQuery({ deep }, null as any)).resolves.toBeDefined();

			expect(Object.prototype.toString.call).toBe(original);
			expect(typeof Object.prototype.toString.call).toBe('function');
			expect(({} as any).polluted).toBeUndefined();
		});

		test('should not corrupt Object.prototype when a builtin key is nested below a real relation', async () => {
			const original = Object.prototype.toString.call;

			await expect(
				sanitizeQuery({ deep: { real_relation: { toString: { call: { _limit: 1 } } } } }, null as any),
			).resolves.toBeDefined();

			expect(Object.prototype.toString.call).toBe(original);
			// The standard type-tag check (used across Node/pino/dateformat) must still work
			expect(Object.prototype.toString.call([])).toBe('[object Array]');
		});

		test('keeps a builtin-named deep key as harmless own data', async () => {
			const sanitizedQuery = await sanitizeQuery({ deep: '{"toString":{"call":{"_limit":1}}}' }, null as any);

			expect(sanitizedQuery.deep).toEqual({ toString: { call: { _limit: 1 } } });
		});
	});
});

describe('alias', () => {
	test('should accept valid value', async () => {
		const alias = { field_a: 'testField' };

		const sanitizedQuery = await sanitizeQuery({ alias }, null as any);

		expect(sanitizedQuery.alias).toEqual({ field_a: 'testField' });
	});

	test('should parse as json when it is a string', async () => {
		const alias = '{ "field_a": "testField" }';

		const sanitizedQuery = await sanitizeQuery({ alias }, null as any);

		expect(sanitizedQuery.alias).toEqual({ field_a: 'testField' });
	});
});
