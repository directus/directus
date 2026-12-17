import type { Query } from '@directus/types';
import { describe, expect, test } from 'vitest';
import { rulesFrom, schema } from '../../../test-utils/build-ast.js';
import { childQuery, rootQuery } from './node-query.js';

const ctx = { schema, rules: null };
const comments = schema.relations.find((relation) => relation.collection === 'comments')!;
const item = schema.relations.find((relation) => relation.field === 'item')!;

describe('rootQuery', () => {
	test('should default the fields to * and the sort to the primary key', () => {
		expect(rootQuery(ctx, 'articles', {})).toEqual({ fields: ['*'], sort: ['id'] });
	});

	test('should keep a requested sort and de-duplicate the fields', () => {
		expect(rootQuery(ctx, 'articles', { fields: ['title', 'title'], sort: ['-title'] })).toEqual({
			fields: ['title'],
			sort: ['-title'],
		});
	});

	test('should replace the fields with the group and sort by its first field', () => {
		expect(rootQuery(ctx, 'articles', { fields: ['title'], group: ['status'], aggregate: { count: ['*'] } })).toEqual({
			fields: ['status'],
			group: ['status'],
			aggregate: { count: ['*'] },
			sort: ['status'],
		});
	});

	test('should drop the fields and the sort of an aggregate without a group', () => {
		expect(rootQuery(ctx, 'articles', { fields: ['title'], sort: ['title'], aggregate: { count: ['*'] } })).toEqual({
			fields: [],
			aggregate: { count: ['*'] },
		});
	});

	test('should fall back to the first allowed field when the rules hide the primary key', () => {
		const rules = rulesFrom([{ collection: 'articles', fields: ['title'] }]);

		expect(rootQuery({ schema, rules }, 'articles', {}).sort).toEqual(['title']);
	});

	test('should leave the query it reads unchanged', () => {
		const query: Query = { aggregate: { count: ['*'] }, sort: ['title'] };

		rootQuery(ctx, 'articles', query);

		expect(query).toEqual({ aggregate: { count: ['*'] }, sort: ['title'] });
	});
});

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

	test('should give an o2m the default sort and its foreign key first in the group, leaving deep unchanged', () => {
		const parent: Query = { deep: { comments: { _group: ['text'] } }, backlink: false };

		expect(childQuery(ctx, parent, 'comments', { relation: comments, type: 'o2m' }, ['text'])).toEqual({
			group: ['article', 'text'],
			sort: ['id'],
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
