import type { Filter } from '@directus/types';
import { describe, expect, test } from 'vitest';
import { schema } from '../../../test-utils/build-ast.js';
import type { BuildContext } from '../build-ast.js';
import { normalizeFilter } from './normalize-filter.js';

const ctx: BuildContext = { schema, rules: null };

const normalize = (filter: Record<string, unknown>, mode: 'user' | 'system' = 'user') =>
	normalizeFilter(ctx, 'articles', filter as Filter, mode);

const follow = '$FOLLOW(articles, author)';

describe('Implicit Some', () => {
	test('should add _some after a Many Relation', () => {
		expect(normalize({ comments: { text: { _contains: 'release' } } })).toEqual({
			comments: { _some: { text: { _contains: 'release' } } },
		});
	});

	test('should keep all conditions of one object in a single _some', () => {
		expect(normalize({ comments: { text: { _and: [{ _starts_with: 'A' }, { _ends_with: 'B' }] } } })).toEqual({
			comments: { _some: { _and: [{ text: { _starts_with: 'A' } }, { text: { _ends_with: 'B' } }] } },
		});
	});

	test('should keep conditions in separate branches in separate _some', () => {
		expect(normalize({ _and: [{ comments: { text: { _eq: 'A' } } }, { comments: { text: { _eq: 'B' } } }] })).toEqual({
			_and: [{ comments: { _some: { text: { _eq: 'A' } } } }, { comments: { _some: { text: { _eq: 'B' } } } }],
		});
	});

	test('should compare the related primary key for Implicit Eq', () => {
		expect(normalize({ comments: { _eq: 3 } })).toEqual({ comments: { _some: { id: { _eq: 3 } } } });
	});

	test.each<[Filter, Filter]>([
		[{ comments: { _null: true } }, { comments: { _none: {} } }],
		[{ comments: { _empty: true } }, { comments: { _none: {} } }],
		[{ comments: { _nnull: false } }, { comments: { _none: {} } }],
		[{ comments: { _eq: null } }, { comments: { _none: {} } }],
		[{ comments: null } as unknown as Filter, { comments: { _none: {} } }],
		[{ comments: { _nnull: true } }, { comments: { _some: {} } }],
		[{ comments: { _nempty: true } }, { comments: { _some: {} } }],
		[{ comments: { _null: false } }, { comments: { _some: {} } }],
		[{ comments: { _neq: null } }, { comments: { _some: {} } }],
		[{ comments: { _in: [1, 2] } }, { comments: { _some: { id: { _in: [1, 2] } } } }],
		[{ comments: { _neq: 1 } }, { comments: { _some: { id: { _neq: 1 } } } }],
		[{ '$FOLLOW(comments, article)': { _gt: 5 } }, { '$FOLLOW(comments, article)': { _some: { id: { _gt: 5 } } } }],
	])('should map %j onto _some or _none', (filter, expected) => {
		expect(normalize(filter)).toEqual(expected);
	});

	test('should leave an m2o compared to its key alone', () => {
		expect(normalize({ author: { _eq: 1 } })).toEqual({ author: { _eq: 1 } });
	});

	test('should follow a junction to the related collection', () => {
		expect(normalize({ tags: { tags_id: { name: { _eq: 'dev' } } } })).toEqual({
			tags: { _some: { tags_id: { name: { _eq: 'dev' } } } },
		});
	});

	test('should add _some after an m2o and to $FOLLOW', () => {
		expect(normalize({ author: { [follow]: { title: { _contains: 'release' } } } })).toEqual({
			author: { [follow]: { _some: { title: { _contains: 'release' } } } },
		});
	});

	test('should keep an explicit _none and apply Implicit Some inside it', () => {
		expect(normalize({ author: { [follow]: { _none: { comments: { text: { _eq: 'dev' } } } } } })).toEqual({
			author: { [follow]: { _none: { comments: { _some: { text: { _eq: 'dev' } } } } } },
		});
	});

	test('should leave an a2o with its scope and unknown fields alone', () => {
		const filter = { _and: [{ 'item:pages': { title: { _eq: 'a' } } }, { nope: { name: { _eq: 'a' } } }] };

		expect(normalize(filter)).toEqual(filter);
	});
});

describe('logical operator movement', () => {
	test('should move a logical operator above a function', () => {
		expect(normalize({ 'year(published_on)': { _and: [{ _gte: 1990 }, { _lte: 1995 }] } })).toEqual({
			_and: [{ 'year(published_on)': { _gte: 1990 } }, { 'year(published_on)': { _lte: 1995 } }],
		});
	});

	test('should move it through an m2o', () => {
		expect(normalize({ author: { name: { _or: [{ _eq: 'a' }, { _eq: 'b' }] } } })).toEqual({
			_or: [{ author: { name: { _eq: 'a' } } }, { author: { name: { _eq: 'b' } } }],
		});
	});

	test('should not move an _and out of a _some', () => {
		const tic = { text: { _contains: 'Tic' } };
		const tac = { text: { _contains: 'Tac' } };
		const toe = { text: { _contains: 'Toe' } };

		expect(normalize({ comments: { _some: { _and: [tic, tac, toe] } } })).toEqual({
			comments: { _some: { _and: [tic, tac, toe] } },
		});
	});
});

describe('simplifications', () => {
	const a = { title: { _contains: 'A' } };
	const b = { title: { _contains: 'B' } };
	const c = { title: { _contains: 'C' } };

	test('should merge nested operators of the same kind', () => {
		expect(normalize({ _and: [{ _and: [a] }, { _and: [b] }] })).toEqual({ _and: [a, b] });
	});

	test('should unwrap a single branch', () => {
		expect(normalize({ _or: [a] })).toEqual(a);
	});

	test('should keep a mixed nesting', () => {
		expect(normalize({ _and: [a, { _or: [b, c] }] })).toEqual({ _and: [a, { _or: [b, c] }] });
	});

	test('should remove duplicate branches and unwrap what is left', () => {
		expect(normalize({ _or: [a, { title: { _contains: 'A' } }] })).toEqual(a);
	});
});

describe('relational operator merging', () => {
	const textA = { text: { _eq: 'A' } };
	const textB = { text: { _eq: 'B' } };

	test('should merge _some on the same path inside an _or', () => {
		expect(normalize({ _or: [{ comments: { _some: textA } }, { comments: { _some: textB } }] })).toEqual({
			comments: { _some: { _or: [textA, textB] } },
		});
	});

	test('should merge _some that Implicit Some added', () => {
		expect(normalize({ _or: [{ comments: textA }, { comments: textB }] })).toEqual({
			comments: { _some: { _or: [textA, textB] } },
		});
	});

	test('should merge _none on the same path inside an _and', () => {
		expect(normalize({ _and: [{ comments: { _none: textA } }, { comments: { _none: textB } }] })).toEqual({
			comments: { _none: { _or: [textA, textB] } },
		});
	});

	test('should merge below an m2o, keeping the other branches in place', () => {
		const title = (value: string) => ({ title: { _eq: value } });

		expect(
			normalize({
				_or: [
					{ author: { [follow]: { _some: title('A') } } },
					{ status: { _eq: 'draft' } },
					{ author: { [follow]: { _some: title('B') } } },
				],
			}),
		).toEqual({
			_or: [{ author: { [follow]: { _some: { _or: [title('A'), title('B')] } } } }, { status: { _eq: 'draft' } }],
		});
	});

	test('should not merge _some inside an _and or _none inside an _or', () => {
		const someAnd = { _and: [{ comments: { _some: textA } }, { comments: { _some: textB } }] };
		const noneOr = { _or: [{ comments: { _none: textA } }, { comments: { _none: textB } }] };

		expect(normalize(someAnd)).toEqual(someAnd);
		expect(normalize(noneOr)).toEqual(noneOr);
	});

	test('should not merge _some on different paths', () => {
		const filter = { _or: [{ comments: { _some: textA } }, { tags: { _some: { id: { _eq: 1 } } } }] };

		expect(normalize(filter)).toEqual(filter);
	});
});

describe('empty filters in a permission rule', () => {
	test('should drop an _or holding {} and a {} in an _and', () => {
		expect(
			normalize({ _and: [{ _or: [{}, { status: { _eq: 'published' } }] }, { title: { _contains: 'A' } }] }, 'system'),
		).toEqual({ title: { _contains: 'A' } });
	});

	test.each([{}, { _and: [] }, { _or: [{}] }, { title: {} }])('should turn %j into {}', (filter) => {
		expect(normalize(filter, 'system')).toEqual({});
	});

	test('should keep a _some with an empty sub-filter, which asks for related items', () => {
		expect(normalize({ _and: [{ comments: { _some: {} } }, {}] }, 'system')).toEqual({ comments: { _some: {} } });
	});
});
