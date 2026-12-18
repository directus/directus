import { describe, expect, test } from 'vitest';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../../permissions/utils/create-error.js';
import { rulesFrom, schema } from '../../../test-utils/build-ast.js';
import { resolveSort } from './resolve-sort.js';

const ctx = { schema, rules: null };

describe('resolveSort', () => {
	test.each([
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
