import { describe, expect, test } from 'vitest';
import { schema } from '../../../test-utils/build-ast.js';
import { buildAst } from '../../build-ast/build-ast.js';
import { planRead } from '../../plan-read/plan-read.js';
import { linkParents } from './link-parents.js';

describe('linkParents', () => {
	test('should throw on a duplicate o2m parent key', () => {
		const { root } = planRead(
			buildAst({ collection: 'articles', query: { fields: ['comments.text'] } }, { schema, rules: null }),
		);

		expect(() => linkParents(root.node, root.nested[0]!, [{ id: 1 }, { id: '1' }])).toThrow(
			"Duplicate parent primary key '1' of 'articles' when merging o2m nested items",
		);
	});
});
