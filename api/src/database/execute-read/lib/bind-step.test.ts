import { useEnv } from '@directus/env';
import { describe, expect, test } from 'vitest';
import { rulesFrom, schema } from '../../../test-utils/build-ast.js';
import { buildAst } from '../../build-ast/build-ast.js';
import { planRead } from '../../plan-read/plan-read.js';
import { bindStep, mergeUserKeys } from './bind-step.js';
import { linkParents } from './link-parents.js';

const RELATIONAL_BATCH_SIZE = Number(useEnv()['RELATIONAL_BATCH_SIZE']);

describe('bindStep', () => {
	test('should bind unique m2o keys in first-seen order, keeping the offset', () => {
		const { root } = planRead(
			buildAst(
				{ collection: 'articles', query: { fields: ['author.name'], deep: { author: { _offset: 2 } } } },
				{ schema, rules: null },
			),
		);

		const step = root.nested[0]!;
		const rows = [{ author: 2 }, { author: null }, { author: 1 }, { author: 2 }];

		expect(bindStep(step, linkParents(root.node, step, rows).keys, 0)).toEqual({
			keys: [[2, 1]],
			pagination: { limit: -1, offset: 2, page: null },
		});
	});

	test('should bind o2m parent keys with the batch window', () => {
		const { root } = planRead(
			buildAst({ collection: 'articles', query: { fields: ['comments.text'] } }, { schema, rules: null }),
		);

		const step = root.nested[0]!;

		expect(bindStep(step, linkParents(root.node, step, [{ id: 1 }, { id: 2 }]).keys, 1)).toEqual({
			keys: [[1, 2]],
			pagination: { limit: RELATIONAL_BATCH_SIZE, offset: RELATIONAL_BATCH_SIZE, page: null },
		});
	});

	test('should bind a2o keys per collection, limited to their count', () => {
		const { root } = planRead(
			buildAst({ collection: 'articles', query: { fields: ['item:pages.title'] } }, { schema, rules: null }),
		);

		const step = root.nested[0]!;

		const rows = [
			{ item: '1', collection: 'pages' },
			{ item: '2', collection: 'headings' },
			{ item: '3', collection: 'pages' },
		];

		expect(bindStep(step, linkParents(root.node, step, rows).keys, 0)).toEqual({
			keys: [['1', '3']],
			pagination: { limit: 2, offset: null, page: null },
		});
	});

	test("should merge the keys into the user's _in without changing the plan", () => {
		const query = { fields: ['comments.text'], deep: { comments: { _filter: { article: { _in: [5, 6, 7] } } } } };
		const { root } = planRead(buildAst({ collection: 'articles', query }, { schema, rules: null }));
		const step = root.nested[0]!;

		expect(mergeUserKeys(step, [1, 2])).toEqual([1, 2, 7]);
		expect(mergeUserKeys(step, [9])).toEqual([9, 6, 7]);
		expect(JSON.stringify(step.statement.where)).toContain('[5,6,7]');
	});

	test("should find the user's _in under the cases", () => {
		const query = { fields: ['comments.text'], deep: { comments: { _filter: { article: { _in: [5, 6, 7] } } } } };

		const rules = rulesFrom([
			{ collection: 'articles' },
			{ collection: 'comments', permissions: { text: { _nnull: true } } },
		]);

		const { root } = planRead(buildAst({ collection: 'articles', query }, { schema, rules }));

		expect(mergeUserKeys(root.nested[0]!, [1])).toEqual([1, 6, 7]);
	});
});
