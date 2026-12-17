import { ForbiddenError, InvalidQueryError } from '@directus/errors';
import type { Filter } from '@directus/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { rulesFrom, schema } from '../../../test-utils/build-ast.js';
import { buildAst } from '../build-ast.js';

const logged = vi.hoisted(() => [] as { level: string; object: unknown; message: string }[]);

vi.mock('../../../logger/index.js', () => ({
	useLogger: () => ({
		error: (object: unknown, message: string) => logged.push({ level: 'error', object, message }),
	}),
}));

beforeEach(() => {
	logged.length = 0;
});

// `articles.owner` and `users.org` aren't in the schema: they stand in for deleted fields
const stale: [string, Filter][] = [
	['{ owner: { _eq: 1 } }', { owner: { _eq: 1 } }],
	['{ owner: { id: { _eq: 1 } } }', { owner: { id: { _eq: 1 } } }],
	['{ author: { org: { _eq: 1 } } }', { author: { org: { _eq: 1 } } }],
	['{ author: { org: { name: { _eq: 1 } } } }', { author: { org: { name: { _eq: 1 } } } }],
	['{ owner: { _some: { id: { _eq: 1 } } } }', { owner: { _some: { id: { _eq: 1 } } } }],
];

describe('resolveCases', () => {
	test.each(stale)('should deny %s with a plain 403 and a log entry', (_name, permissions) => {
		const rules = rulesFrom([{ collection: 'articles', permissions }]);

		expect(() => buildAst({ collection: 'articles', query: { fields: ['id'] } }, { schema, rules })).toThrow(
			new ForbiddenError(),
		);

		expect(logged).toEqual([
			{
				level: 'error',
				object: expect.objectContaining({ collection: 'articles', action: 'read', policy: 'p1', permission: 1 }),
				message: expect.stringContaining("Permission rule doesn't resolve"),
			},
		]);
	});

	test('should not fail a stale rule next to a {} rule', () => {
		const rules = rulesFrom([
			{ collection: 'articles', permissions: { owner: { _eq: 1 } } },
			{ collection: 'articles', permissions: {} },
		]);

		expect(() => buildAst({ collection: 'articles', query: {} }, { schema, rules })).not.toThrow();
		expect(logged).toEqual([]);
	});

	test.each([
		['title', 'title'],
		['author.name', 'author'],
		['comments.text', 'comments'],
		['item:pages.title', 'item'],
		['count(comments)', 'comments'],
	])('should deny a stale rule the case of %s uses, even next to {}', (field, granted) => {
		const rules = rulesFrom([
			{ collection: 'articles', permissions: { owner: { _eq: 1 } }, fields: [granted] },
			{ collection: 'articles', permissions: {}, fields: ['id'] },
			{ collection: 'users' },
			{ collection: 'comments' },
			{ collection: 'pages' },
		]);

		expect(() => buildAst({ collection: 'articles', query: { fields: ['id', field] } }, { schema, rules })).toThrow(
			new ForbiddenError(),
		);
	});

	test('should keep the joins a stale rule still makes next to a {} rule', () => {
		const rules = rulesFrom([
			{ collection: 'articles', permissions: { author: { org: { _eq: 1 } }, owner: { _eq: 1 } } },
			{ collection: 'articles', permissions: {} },
		]);

		const root = buildAst({ collection: 'articles', query: {} }, { schema, rules });

		expect(root.cases[0]).toMatchObject({
			error: new InvalidQueryError({ reason: 'Invalid filter key "org" on "users"' }),
			joins: [{ parts: ['author', 'org'], hops: [expect.objectContaining({ type: 'm2o', to: 'users' })] }],
		});
	});

	test('should not join the relational leaf of a stale rule', () => {
		const rules = rulesFrom([
			{ collection: 'comments', permissions: { article: { author: { _eq: 1 } }, owner: { _eq: 1 } } },
			{ collection: 'comments', permissions: {} },
		]);

		const root = buildAst({ collection: 'comments', query: {} }, { schema, rules });

		expect(root.cases[0]).toMatchObject({
			joins: [{ parts: ['article', 'author'], hops: [expect.objectContaining({ type: 'm2o', to: 'articles' })] }],
		});
	});

	test('should deny a stale rule on the collection a _some filter reads', () => {
		const rules = rulesFrom([
			{ collection: 'articles' },
			{ collection: 'comments', permissions: { owner: { _eq: 1 } } },
		]);

		const query = { fields: ['id'], filter: { comments: { _some: { text: { _eq: 'a' } } } } };

		expect(() => buildAst({ collection: 'articles', query }, { schema, rules })).toThrow(new ForbiddenError());
	});

	test('should deny a stale rule on the collection a selected count reads', () => {
		const rules = rulesFrom([
			{ collection: 'articles' },
			{ collection: 'comments', permissions: { owner: { _eq: 1 } } },
		]);

		expect(() =>
			buildAst({ collection: 'articles', query: { fields: ['count(comments)'] } }, { schema, rules }),
		).toThrow(new ForbiddenError());
	});

	test('should not deny a stale rule on the collection of an empty _some', () => {
		const rules = rulesFrom([
			{ collection: 'articles' },
			{ collection: 'comments', permissions: { owner: { _eq: 1 } } },
		]);

		const query = { fields: ['id'], filter: { comments: { _some: {} } } };

		expect(() => buildAst({ collection: 'articles', query }, { schema, rules })).not.toThrow();
	});

	test('should not check the branches of an _or holding {} inside a rule', () => {
		const rules = rulesFrom([{ collection: 'articles', permissions: { _or: [{}, { owner: { _eq: 1 } }] } }]);

		expect(() => buildAst({ collection: 'articles', query: { fields: ['id'] } }, { schema, rules })).not.toThrow();
	});

	test('should resolve a rule that hops into an inactive collection', () => {
		const rules = rulesFrom([{ collection: 'articles', permissions: { 'item:archive': { title: { _eq: 'a' } } } }]);

		const root = buildAst({ collection: 'articles', query: { fields: ['id'] } }, { schema, rules });

		expect(root.cases).toEqual([
			{
				rule: { 'item:archive': { title: { _eq: 'a' } } },
				filter: [
					{
						kind: 'conditional',
						path: expect.objectContaining({ parts: ['item:archive', 'title'] }),
						operator: '_eq',
						value: 'a',
					},
				],
			},
		]);
	});

	test('should deny a rule on a field named _id', () => {
		const rules = rulesFrom([{ collection: 'underscored', permissions: { _id: { _eq: 1 } } }]);

		expect(() => buildAst({ collection: 'underscored', query: {} }, { schema, rules })).toThrow(new ForbiddenError());
	});
});
