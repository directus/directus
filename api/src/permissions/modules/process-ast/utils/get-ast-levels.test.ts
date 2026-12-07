import { describe, expect, test } from 'vitest';
import type { AST } from '../../../../types/ast.js';
import { walkAst } from './get-ast-levels.js';

function createAst(): AST {
	return {
		type: 'root',
		name: 'articles',
		query: {},
		cases: [],
		children: [
			{ type: 'field', name: 'title', fieldKey: 'title', alias: false, whenCase: [] },
			{
				type: 'm2o',
				name: 'authors',
				fieldKey: 'author',
				relation: { collection: 'articles', field: 'author', related_collection: 'authors' },
				query: {},
				cases: [],
				children: [
					{
						type: 'o2m',
						name: 'books',
						fieldKey: 'books',
						relation: {
							collection: 'books',
							field: 'author',
							related_collection: 'authors',
							meta: { one_field: 'books' },
						},
						query: {},
						cases: [],
						children: [],
					},
				],
			},
			{
				type: 'a2o',
				names: ['pages', 'posts'],
				fieldKey: 'item',
				relation: { collection: 'articles', field: 'item', related_collection: null },
				query: { pages: {}, posts: {} },
				cases: {},
				children: { pages: [], posts: [] },
			},
			{
				type: 'functionField',
				name: 'count',
				fieldKey: 'count(tags)',
				relatedCollection: 'tags',
				query: {},
				cases: [],
				whenCase: [],
			},
		],
	} as unknown as AST;
}

describe('getAstLevels', () => {
	test('yields the levels of the AST, parents first', () => {
		const levels = [...walkAst(createAst())];

		expect(levels.map(({ collection, path }) => [collection, path.join('.')])).toEqual([
			['articles', ''],
			['authors', 'author'],
			['books', 'author.books'],
			['pages', 'item:pages'],
			['posts', 'item:posts'],
		]);
	});

	test('writes the cases to the node of the level', () => {
		const ast = createAst();
		const levels = [...walkAst(ast)];

		levels[0]!.cases = [{ id: { _eq: 0 } }];
		levels[1]!.cases = [{ id: { _eq: 1 } }];
		levels.find(({ collection }) => collection === 'pages')!.cases = [{ id: { _eq: 2 } }];

		expect(ast.cases).toEqual([{ id: { _eq: 0 } }]);
		expect((ast.children[1] as any).cases).toEqual([{ id: { _eq: 1 } }]);
		expect((ast.children[2] as any).cases).toEqual({ pages: [{ id: { _eq: 2 } }] });
	});
});
