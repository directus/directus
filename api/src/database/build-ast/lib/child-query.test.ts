import type { Query } from '@directus/types';
import { describe, expect, test } from 'vitest';
import { schema } from '../../../test-utils/build-ast.js';
import { childQuery } from './child-query.js';

const ctx = { schema, rules: null };
const comments = schema.relations.find((relation) => relation.collection === 'comments')!;
const item = schema.relations.find((relation) => relation.field === 'item')!;

describe('childQuery', () => {
	test('should read the deep entry of an m2o as is', () => {
		const parent: Query = { deep: { author: { _limit: 2, name: { _limit: 1 } } } };

		expect(childQuery(ctx, parent, 'author', { relation: comments, type: 'm2o' }, ['name'])).toEqual({
			limit: 2,
			fields: ['name'],
			deep: { _limit: 2, name: { _limit: 1 } },
			backlink: true,
		});
	});

	test('should sort a grouped o2m by its first group field and put its foreign key first in the group, leaving deep unchanged', () => {
		const parent: Query = { deep: { comments: { _group: ['text'] } }, backlink: false };

		expect(childQuery(ctx, parent, 'comments', { relation: comments, type: 'o2m' }, ['text'])).toEqual({
			group: ['article', 'text'],
			sort: ['text'],
			fields: ['text'],
			deep: { _group: ['text'] },
			backlink: false,
		});

		expect(parent).toEqual({ deep: { comments: { _group: ['text'] } }, backlink: false });
	});

	test('should give an a2o collection an empty alias and keep its missing deep entry', () => {
		expect(childQuery(ctx, {}, 'item:pages', { relation: item, type: 'a2o' }, [])).toEqual({
			alias: {},
			fields: [],
			deep: undefined,
			backlink: true,
		});
	});
});
