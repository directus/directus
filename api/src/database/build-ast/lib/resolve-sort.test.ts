import { InvalidQueryError } from '@directus/errors';
import { describe, expect, test } from 'vitest';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../../permissions/utils/create-error.js';
import { rulesFrom, schema } from '../../../test-utils/build-ast.js';
import { resolveSort } from './resolve-sort.js';

const ctx = { schema, rules: null };
const itemRule = { status: { _eq: 'published' } };

const fieldRules = rulesFrom([
	{ collection: 'articles', permissions: itemRule, fields: ['title'] },
	{ collection: 'articles', permissions: {}, fields: ['id', 'author'] },
	{ collection: 'users' },
]);

describe('resolveSort', () => {
	test.each([
		{ name: 'a json field', collection: 'kinds', sort: 'json', field: 'json' },
		{ name: 'a geometry field', collection: 'kinds', sort: 'geometry', field: 'geometry' },
		{ name: 'an unknown field', collection: 'kinds', sort: 'unknown', field: 'unknown' },
		{
			name: "a relational alias, by the related collection's key",
			collection: 'articles',
			sort: 'comments',
			field: 'id',
		},
		{ name: 'a relational count', collection: 'articles', sort: 'count(comments)', field: 'comments' },
		{ name: 'a json path', collection: 'articles', sort: 'json(data, a)', field: 'data' },
	])('should resolve $name', ({ collection, sort, field }) => {
		const [resolved] = resolveSort(ctx, collection, [`-${sort}`], {}, '', {});

		expect(resolved).toMatchObject({ raw: sort, order: 'desc', path: { field: { field } } });
	});

	test.each([
		{ name: 'an alias whose relation is gone', collection: 'kinds', sort: 'orphan', query: {} },
		{ name: 'a hash field', collection: 'kinds', sort: '-hash', query: {} },
		{ name: 'a concealed field', collection: 'kinds', sort: 'concealed', query: {} },
		{ name: 'an encrypted field', collection: 'kinds', sort: 'encrypted', query: {} },
		{ name: 'a concealed field through a relation', collection: 'articles', sort: 'author.password', query: {} },
		{ name: 'a query alias of a hash field', collection: 'kinds', sort: 'h', query: { alias: { h: 'hash' } } },
	])('should reject $name', ({ collection, sort, query }) => {
		const raw = sort.replace(/^-/, '');

		expect(() => resolveSort(ctx, collection, [sort], query, '', {})).toThrow(
			new InvalidQueryError({ reason: `Field "${raw}" can't be sorted against` }),
		);
	});

	test.each([
		{ name: 'a field a rule without a filter grants', sort: 'id' },
		{ name: 'a relation and its field every rule grants', sort: 'author.name' },
		{ name: 'a field when grouping', sort: 'title', query: { group: ['title'] } },
	])('should allow sorting on $name under field rules', ({ sort, query }) => {
		const [resolved] = resolveSort({ schema, rules: fieldRules }, 'articles', [sort], query ?? {}, '', {});

		expect(resolved).toMatchObject({ raw: sort });
	});

	test.each([
		{
			name: 'a field only some rules grant',
			sort: 'title',
			rules: fieldRules,
			error: createFieldsForbiddenError('', 'articles', ['title']),
		},
		{
			name: 'a related field only some rules grant',
			sort: 'author.name',
			rules: rulesFrom([
				{ collection: 'articles' },
				{ collection: 'users', permissions: itemRule, fields: ['name'] },
				{ collection: 'users', permissions: {}, fields: ['id'] },
			]),
			error: createFieldsForbiddenError('author', 'users', ['name']),
		},
		{
			name: 'a relation only some rules grant',
			sort: 'author.name',
			rules: rulesFrom([
				{ collection: 'articles', permissions: itemRule, fields: ['author'] },
				{ collection: 'articles', permissions: {}, fields: ['id'] },
				{ collection: 'users' },
			]),
			error: createFieldsForbiddenError('', 'articles', ['author']),
		},
	])('should forbid sorting on $name', ({ sort, rules, error }) => {
		expect(() => resolveSort({ schema, rules }, 'articles', [sort], {}, '', {})).toThrow(error);
	});

	test.each([
		{
			name: 'a relational alias whose collection has no rules',
			sort: 'comments',
			rows: [{ collection: 'articles' }],
			error: createCollectionForbiddenError('comments', 'comments'),
		},
		{
			name: "a relational alias whose collection's key isn't allowed",
			sort: 'comments',
			rows: [{ collection: 'articles' }, { collection: 'comments', fields: ['text'] }],
			error: createFieldsForbiddenError('comments', 'comments', ['id']),
		},
		{
			name: "a $FOLLOW whose collection's key isn't allowed",
			sort: '$FOLLOW(comments, article)',
			rows: [{ collection: 'articles' }, { collection: 'comments', fields: ['text', 'article'] }],
			error: createFieldsForbiddenError('$FOLLOW(comments, article)', 'comments', ['id']),
		},
	])('should forbid $name', ({ sort, rows, error }) => {
		expect(() => resolveSort({ schema, rules: rulesFrom(rows) }, 'articles', [sort], {}, '', {})).toThrow(error);
	});

	test("should resolve a relational alias whose collection's key is allowed", () => {
		const rules = rulesFrom([{ collection: 'articles' }, { collection: 'comments', fields: ['id'] }]);
		const [resolved] = resolveSort({ schema, rules }, 'articles', ['comments'], {}, '', {});

		expect(resolved).toMatchObject({ raw: 'comments', path: { field: { field: 'id' } } });
	});

	test("should forbid a relational alias whose collection isn't in the schema", () => {
		const { comments: _, ...collections } = schema.collections;

		expect(() =>
			resolveSort({ schema: { ...schema, collections }, rules: null }, 'articles', ['comments'], {}, '', {}),
		).toThrow(createCollectionForbiddenError('comments', 'comments'));
	});
});
