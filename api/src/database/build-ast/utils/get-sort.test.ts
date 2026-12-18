import { describe, expect, test } from 'vitest';
import { rulesFrom, schema } from '../../../test-utils/build-ast.js';
import { getSort } from './get-sort.js';

const comments = schema.relations.find((relation) => relation.collection === 'comments')!;
const sortedComments = { ...comments, meta: { ...comments.meta!, sort_field: 'text' } };

describe('getSort', () => {
	test.each([
		{
			name: 'the requested sort over the group',
			options: { collection: 'articles', sort: ['-title'], group: ['status'] },
			rules: null,
			expected: ['-title'],
		},
		{
			name: "the group's first field, even when the rules allow no fields",
			options: { collection: 'articles', group: ['status', 'title'] },
			rules: rulesFrom([]),
			expected: ['status'],
		},
		{ name: 'the primary key by default', options: { collection: 'articles' }, rules: null, expected: ['id'] },
		{ name: "the collection's sort field", options: { collection: 'sorted' }, rules: null, expected: ['sort'] },
		{
			name: "the relation's sort field",
			options: { collection: 'comments', relation: sortedComments },
			rules: null,
			expected: ['text'],
		},
		{
			name: 'the default when the rules allow *',
			options: { collection: 'articles' },
			rules: rulesFrom([{ collection: 'articles', fields: ['*'] }]),
			expected: ['id'],
		},
		{
			name: 'the default when the rules list it after other fields',
			options: { collection: 'articles' },
			rules: rulesFrom([{ collection: 'articles', fields: ['title', 'id'] }]),
			expected: ['id'],
		},
		{
			name: 'the first allowed sortable field when the rules hide the default',
			options: { collection: 'articles' },
			rules: rulesFrom([{ collection: 'articles', fields: ['comments', 'data', 'title'] }]),
			expected: ['title'],
		},
		{
			name: "the first allowed field when the rules hide the relation's sort field",
			options: { collection: 'comments', relation: sortedComments },
			rules: rulesFrom([{ collection: 'comments', fields: ['id', 'article'] }]),
			expected: ['id'],
		},
		{
			name: 'the first field allowed on all items when a rule hides the default',
			options: { collection: 'articles' },
			rules: rulesFrom([
				{ collection: 'articles', permissions: { status: { _eq: 'a' } }, fields: ['id', 'title', 'status'] },
				{ collection: 'articles', permissions: { rating: { _gt: 1 } }, fields: ['status', 'title'] },
			]),
			expected: ['title'],
		},
		{
			name: 'the first field a rule without a filter allows when a rule hides the default',
			options: { collection: 'articles' },
			rules: rulesFrom([
				{ collection: 'articles', permissions: { status: { _eq: 'a' } }, fields: ['id'] },
				{ collection: 'articles', permissions: {}, fields: ['status'] },
			]),
			expected: ['status'],
		},
		{
			name: 'null when the rules allow no sortable field',
			options: { collection: 'articles' },
			rules: rulesFrom([{ collection: 'articles', fields: ['comments', 'data'] }]),
			expected: null,
		},
		{
			name: 'null when no field is allowed on all items',
			options: { collection: 'articles' },
			rules: rulesFrom([
				{ collection: 'articles', permissions: { status: { _eq: 'a' } }, fields: ['id'] },
				{ collection: 'articles', permissions: { rating: { _gt: 1 } }, fields: ['title'] },
			]),
			expected: null,
		},
		{
			name: 'null when the collection has no rules',
			options: { collection: 'articles' },
			rules: rulesFrom([]),
			expected: null,
		},
	])('should return $name', ({ options, rules, expected }) => {
		expect(getSort(options, { schema, rules })).toEqual(expected);
	});

	test.each(['orphan', 'hash', 'concealed', 'encrypted', 'json', 'geometry', 'unknown'])(
		'should skip a %s field when falling back to the first allowed field',
		(field) => {
			const rules = rulesFrom([{ collection: 'kinds', fields: [field, 'name'] }]);

			expect(getSort({ collection: 'kinds' }, { schema, rules })).toEqual(['name']);
		},
	);
});
