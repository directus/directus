import { describe, expect, test } from 'vitest';
import { schema } from '../../../test-utils/build-ast.js';
import { classifyField } from './classify-field.js';

const ctx = { schema, rules: null };

describe('classifyField', () => {
	test('should classify a plain field', () => {
		expect(classifyField(ctx, 'articles', 'title', undefined)).toEqual({
			type: 'field',
			fieldKey: 'title',
			name: 'title',
			field: 'title',
			resultKey: 'title',
		});
	});

	test('should classify a field with a column function, keyed by the function applied', () => {
		expect(classifyField(ctx, 'articles', 'year(published_on)', undefined)).toEqual({
			type: 'field',
			fieldKey: 'year(published_on)',
			name: 'year(published_on)',
			field: 'published_on',
			resultKey: 'published_on_year',
		});
	});

	test('should read an alias as the field behind it, keyed by the alias', () => {
		expect(classifyField(ctx, 'articles', 'headline', { headline: 'title' })).toEqual({
			type: 'field',
			fieldKey: 'headline',
			name: 'title',
			field: 'title',
			resultKey: 'headline',
		});
	});

	test('should classify a json path', () => {
		expect(classifyField(ctx, 'articles', 'json(data, a)', undefined)).toEqual({
			type: 'json',
			fieldKey: 'json(data, a)',
			name: 'json(data, a)',
			field: 'data',
			resultKey: 'data_a_json',
		});
	});

	test('should classify a count of an o2m field', () => {
		expect(classifyField(ctx, 'articles', 'count(comments)', undefined)).toEqual({
			type: 'count',
			fieldKey: 'count(comments)',
			name: 'count(comments)',
			field: 'comments',
			counted: { field: 'comments', collection: 'comments' },
			resultKey: 'comments_count',
		});
	});

	test("should parse a count's field like a plain key's, apart from the field it counts", () => {
		expect(classifyField(ctx, 'articles', 'count((comments))', undefined)).toMatchObject({
			type: 'count',
			field: '(comments',
			counted: { field: 'comments', collection: 'comments' },
		});
	});

	test('should classify a count of any other field as a column function', () => {
		expect(classifyField(ctx, 'articles', 'count(data)', undefined)).toEqual({
			type: 'field',
			fieldKey: 'count(data)',
			name: 'count(data)',
			field: 'data',
			resultKey: 'data_count',
		});
	});

	test.each(['year()', 'json()'])(
		'should classify %s, a function without an argument, as a field named as written',
		(fieldKey) => {
			expect(classifyField(ctx, 'articles', fieldKey, undefined)).toEqual({
				type: 'field',
				fieldKey,
				name: fieldKey,
				field: fieldKey,
				resultKey: fieldKey,
			});
		},
	);

	test.each([
		['author.name', { type: 'relational', root: 'author', scope: null, rest: 'name' }],
		['comments', { type: 'relational', root: 'comments', scope: null, rest: null }],
		['item:pages.title', { type: 'relational', root: 'item', scope: 'pages', rest: 'title' }],
		['author.year(name)', { type: 'relational', root: 'author', scope: null, rest: 'year(name)' }],
		['item:pages', { type: 'relational', root: 'item', scope: 'pages', rest: null }],
		['item:', { type: 'relational', root: 'item', scope: '', rest: null }],
		['item:.title', { type: 'relational', root: 'item', scope: '', rest: 'title' }],
		['item:pages:headings.title', { type: 'relational', root: 'item', scope: 'pages:headings', rest: 'title' }],
	])('should classify %s as a relation', (fieldKey, expected) => {
		expect(classifyField(ctx, 'articles', fieldKey, undefined)).toEqual(expected);
	});

	test('should key a relation reached through an alias by the alias', () => {
		expect(classifyField(ctx, 'articles', 'notes', { notes: 'comments' })).toEqual({
			type: 'relational',
			root: 'notes',
			scope: null,
			rest: null,
		});

		expect(classifyField(ctx, 'articles', 'writer', { writer: 'author.name' })).toEqual({
			type: 'relational',
			root: 'writer',
			scope: null,
			rest: null,
		});
	});

	test('should read an alias of an m2o field without a path as its foreign key', () => {
		expect(classifyField(ctx, 'articles', 'writer', { writer: 'author' })).toEqual({
			type: 'field',
			fieldKey: 'writer',
			name: 'author',
			field: 'author',
			resultKey: 'writer',
		});
	});
});
