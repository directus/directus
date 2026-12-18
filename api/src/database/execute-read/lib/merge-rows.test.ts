import type { Item } from '@directus/types';
import { describe, expect, test } from 'vitest';
import { schema } from '../../../test-utils/build-ast.js';
import { buildAst } from '../../build-ast/build-ast.js';
import { planRead } from '../../plan-read/plan-read.js';
import { linkParents } from './link-parents.js';
import { mergeRows } from './merge-rows.js';

function plan(fields: string[]) {
	return planRead(buildAst({ collection: 'articles', query: { fields } }, { schema, rules: null }));
}

describe('mergeRows', () => {
	test('should add o2m rows with an array foreign key to every parent', () => {
		const { root } = plan(['comments.text']);
		const step = root.nested[0]!;
		const parents: Item[] = [{ id: 1 }, { id: 2 }];
		const link = linkParents(root.node, step, parents);

		mergeRows(root.node, step, link, [{ text: 'a', article: [1, 2] }], parents, { slice: true });

		expect(parents).toEqual([
			{ id: 1, comments: [{ text: 'a', article: [1, 2] }] },
			{ id: 2, comments: [{ text: 'a', article: [1, 2] }] },
		]);
	});

	test('should match an a2o key loosely', () => {
		const { root } = plan(['item:pages.title']);
		const step = root.nested.find(({ node }) => node.collection === 'pages')!;
		const parents: Item[] = [{ item: '01', collection: 'pages' }];
		const link = linkParents(root.node, step, parents);

		mergeRows(root.node, step, link, [{ id: 1, title: 'a' }], parents, { slice: true });

		expect(parents[0]!['item']).toEqual({ id: 1, title: 'a' });
	});

	test('should set an a2o field to null when its collection has no step', () => {
		const { root } = plan(['item:pages.title']);
		const step = root.nested.find(({ node }) => node.collection === 'pages')!;
		const parents: Item[] = [{ item: '1', collection: 'archive' }];
		const link = linkParents(root.node, step, parents);

		mergeRows(root.node, step, link, [{ id: 1, title: 'a' }], parents, { slice: true });

		expect(parents).toEqual([{ item: null, collection: 'archive' }]);
	});
});
