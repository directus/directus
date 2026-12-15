import type { CollectionVersioning, DeepPartial, SchemaOverview } from '@directus/types';
import { beforeAll, expect, test, vi } from 'vitest';
import { toAccess } from '../../../../__utils__/access.js';
import type { AST } from '../../../../types/ast.js';
import { getUnaliasedFieldKey } from '../../../utils/get-unaliased-field-key.js';
import { injectCases } from './inject-cases.js';

vi.mock('../../../utils/get-unaliased-field-key.js');

const read = (shadow: string) => ({ shadow: { collection: shadow } }) as CollectionVersioning;

const schema = {
	collections: {},
	relations: [],
	versioning: { articles: read('directus_shadow_articles'), authors: read('directus_shadow_authors') },
} as unknown as SchemaOverview;

beforeAll(() => {
	vi.clearAllMocks();

	// This just returns the field key, normally the ast would be of a proper type and getUnaliasedFieldKey would work
	vi.mocked(getUnaliasedFieldKey).mockImplementation((field) => field.fieldKey);
});

test('Injects cases related to ast', () => {
	const ast: DeepPartial<AST> = {
		name: 'test-collection-a',
		cases: [],
		children: [{ fieldKey: 'test-field-a' }],
	};

	const rules = toAccess([
		{ collection: 'test-collection-a', permissions: { status: { _eq: 'published' } }, fields: ['test-field-a'] },
		{ collection: 'test-collection-b', fields: [] },
	]).read;

	injectCases(ast as AST, rules, schema);

	expect(ast.cases).toEqual([{ status: { _eq: 'published' } }]);
});

test('Ignores cases for fields that are not requested', () => {
	const ast: DeepPartial<AST> = {
		name: 'test-collection-a',
		cases: [],
		children: [{ fieldKey: 'test-field-a' }],
	};

	const rules = toAccess([
		{ collection: 'test-collection-a', permissions: { status: { _eq: 'published' } }, fields: ['test-field-a'] },
		{ collection: 'test-collection-a', fields: ['not-requested-field'] },
	]).read;

	injectCases(ast as AST, rules, schema);

	expect(ast.cases).toEqual([{ status: { _eq: 'published' } }]);
});

test('Adds cases that apply to fields in ast children', () => {
	const ast: DeepPartial<AST> = {
		name: 'test-collection-a',
		cases: [],
		children: [
			{ fieldKey: 'test-field-a', whenCase: [] },
			{ fieldKey: 'test-field-b', whenCase: [] },
			{ fieldKey: 'test-field-c', whenCase: [] },
		],
	};

	const rules = toAccess([
		{
			collection: 'test-collection-a',
			permissions: { status: { _eq: 'published' } },
			fields: ['test-field-a', 'test-field-b'],
		},
		{
			collection: 'test-collection-a',
			permissions: { status: { _eq: 'draft' } },
			fields: ['test-field-b', 'test-field-c'],
		},
	]).read;

	injectCases(ast as AST, rules, schema);

	expect(ast.children).toEqual([
		{
			fieldKey: 'test-field-a',
			whenCase: [0],
		},
		{
			fieldKey: 'test-field-b',
			whenCase: [0, 1],
		},
		{
			fieldKey: 'test-field-c',
			whenCase: [1],
		},
	]);
});

test('Ignores cases for fields that are allowed by "all" permissions', () => {
	const ast: DeepPartial<AST> = {
		name: 'test-collection-a',
		cases: [],
		children: [{ fieldKey: 'test-field-a', whenCase: [] }],
	};

	const rules = toAccess([
		{ collection: 'test-collection-a', permissions: { status: { _eq: 'published' } }, fields: ['test-field-a'] },

		// This permission says you can always get field-a no matter what, so the permission above should be ignored
		{ collection: 'test-collection-a', permissions: {}, fields: ['test-field-a'] },
	]).read;

	injectCases(ast as AST, rules, schema);

	expect(ast.children).toEqual([
		{
			fieldKey: 'test-field-a',
			whenCase: [], // empty as there's a "all" permission
		},
	]);
});

test('Ignores cases for fields that are allowed by a "*" permission without a filter', () => {
	const ast: DeepPartial<AST> = {
		name: 'test-collection-a',
		cases: [],
		children: [
			{ fieldKey: 'test-field-a', whenCase: [] },
			{ fieldKey: 'test-field-b', whenCase: [] },
		],
	};

	const rules = toAccess([
		{ collection: 'test-collection-a', fields: ['*'] },
		{ collection: 'test-collection-a', permissions: { status: { _eq: 'draft' } }, fields: ['test-field-b'] },
	]).read;

	injectCases(ast as AST, rules, schema);

	expect(ast.cases).toEqual([{}, { status: { _eq: 'draft' } }]);

	expect(ast.children).toEqual([
		{ fieldKey: 'test-field-a', whenCase: [] },
		{ fieldKey: 'test-field-b', whenCase: [] },
	]);
});

// In real life usage, the inject function is called after the AST has already been validated for
// access, so this error should never be thrown in production use
test('Errors out when there are no permissions for the requested fields', () => {
	const ast: DeepPartial<AST> = {
		name: 'test-collection-a',
		cases: [],
		children: [{ fieldKey: 'test-field-a', whenCase: [] }],
	};

	const rules = toAccess([
		{ collection: 'test-collection-a', permissions: { status: { _eq: 'published' } }, fields: ['test-field-b'] },
	]).read;

	expect(() => injectCases(ast as AST, rules, schema)).toThrow();
});

test('Adds the cases to each field if affected fields is *', () => {
	const ast: DeepPartial<AST> = {
		name: 'test-collection-a',
		cases: [],
		children: [
			{ fieldKey: 'test-field-a', whenCase: [] },
			{ fieldKey: 'test-field-b', whenCase: [] },
			{ fieldKey: 'test-field-c', whenCase: [] },
		],
	};

	const rules = toAccess([
		{
			collection: 'test-collection-a',
			permissions: { status: { _eq: 'published' } },
			fields: ['*'],
		},
		{
			collection: 'test-collection-a',
			permissions: { status: { _eq: 'draft' } },
			fields: ['test-field-b', 'test-field-c'],
		},
	]).read;

	injectCases(ast as AST, rules, schema);

	expect(ast.children).toEqual([
		{
			fieldKey: 'test-field-a',
			whenCase: [0],
		},
		{
			fieldKey: 'test-field-b',
			whenCase: [0, 1],
		},
		{
			fieldKey: 'test-field-c',
			whenCase: [0, 1],
		},
	]);
});

test('Processes m2o children recursively', () => {
	const ast: DeepPartial<AST> = {
		name: 'test-collection-a',
		cases: [],
		children: [
			{ fieldKey: 'test-field-a', whenCase: [] },
			{
				type: 'm2o',
				fieldKey: 'test-field-b',
				relation: { related_collection: 'test-collection-b' },
				children: [
					{ fieldKey: 'test-field-related-a', whenCase: [] },
					{ fieldKey: 'test-field-related-b', whenCase: [] },
				],
			},
		],
	};

	const rules = toAccess([
		{
			collection: 'test-collection-a',
			permissions: { status: { _eq: 'published' } },
			fields: ['*'],
		},
		{
			collection: 'test-collection-b',
			permissions: { status: { _eq: 'draft' } },
			fields: ['test-field-related-a'],
		},
		{
			collection: 'test-collection-b',
			permissions: { status: { _eq: 'under-review' } },
			fields: ['test-field-related-b'],
		},
	]).read;

	injectCases(ast as AST, rules, schema);

	expect(ast.children).toEqual([
		{ fieldKey: 'test-field-a', whenCase: [0] },
		{
			type: 'm2o',
			fieldKey: 'test-field-b',
			relation: { related_collection: 'test-collection-b' },
			cases: [{ status: { _eq: 'draft' } }, { status: { _eq: 'under-review' } }],
			whenCase: [0],
			children: [
				{ fieldKey: 'test-field-related-a', whenCase: [0] },
				{ fieldKey: 'test-field-related-b', whenCase: [1] },
			],
		},
	]);
});

test('Processes o2m children recursively', () => {
	const ast: DeepPartial<AST> = {
		name: 'test-collection-a',
		cases: [],
		children: [
			{ fieldKey: 'test-field-a', whenCase: [] },
			{
				type: 'o2m',
				fieldKey: 'test-field-b',
				relation: { collection: 'test-collection-b', meta: { one_field: 'test-field-b' } },
				children: [
					{ fieldKey: 'test-field-related-a', whenCase: [] },
					{ fieldKey: 'test-field-related-b', whenCase: [] },
				],
			},
		],
	};

	const rules = toAccess([
		{
			collection: 'test-collection-a',
			permissions: { status: { _eq: 'published' } },
			fields: ['*'],
		},
		{
			collection: 'test-collection-b',
			permissions: { status: { _eq: 'draft' } },
			fields: ['test-field-related-a'],
		},
		{
			collection: 'test-collection-b',
			permissions: { status: { _eq: 'under-review' } },
			fields: ['test-field-related-b'],
		},
	]).read;

	injectCases(ast as AST, rules, schema);

	expect(ast.children).toEqual([
		{ fieldKey: 'test-field-a', whenCase: [0] },
		{
			type: 'o2m',
			fieldKey: 'test-field-b',
			relation: { collection: 'test-collection-b', meta: { one_field: 'test-field-b' } },
			cases: [{ status: { _eq: 'draft' } }, { status: { _eq: 'under-review' } }],
			whenCase: [0],
			children: [
				{ fieldKey: 'test-field-related-a', whenCase: [0] },
				{ fieldKey: 'test-field-related-b', whenCase: [1] },
			],
		},
	]);
});

test('Processes a2o children recursively', () => {
	const ast: DeepPartial<AST> = {
		name: 'test-collection-a',
		cases: [],
		children: [
			{ fieldKey: 'test-field-a', whenCase: [] },
			{
				type: 'a2o',
				fieldKey: 'test-field-b',
				names: ['test-collection-b', 'test-collection-c'],
				relation: { field: 'test-field-b' },
				cases: {},
				query: { 'test-collection-b': {}, 'test-collection-c': {} },
				children: {
					'test-collection-b': [
						{ fieldKey: 'test-field-related-a', whenCase: [] },
						{ fieldKey: 'test-field-related-b', whenCase: [] },
					],
					'test-collection-c': [],
				},
			},
		],
	};

	const rules = toAccess([
		{
			collection: 'test-collection-a',
			permissions: { status: { _eq: 'published' } },
			fields: ['*'],
		},
		{
			collection: 'test-collection-b',
			permissions: { status: { _eq: 'draft' } },
			fields: ['test-field-related-a'],
		},
		{
			collection: 'test-collection-b',
			permissions: { status: { _eq: 'under-review' } },
			fields: ['test-field-related-b'],
		},
		{
			collection: 'test-collection-c',
			permissions: {},
			fields: ['*'],
		},
	]).read;

	injectCases(ast as AST, rules, schema);

	expect(ast.children).toEqual([
		{ fieldKey: 'test-field-a', whenCase: [0] },
		{
			type: 'a2o',
			fieldKey: 'test-field-b',
			names: ['test-collection-b', 'test-collection-c'],
			relation: { field: 'test-field-b' },
			query: { 'test-collection-b': {}, 'test-collection-c': {} },
			cases: {
				'test-collection-b': [{ status: { _eq: 'draft' } }, { status: { _eq: 'under-review' } }],
				'test-collection-c': [{}],
			},
			whenCase: [0],
			children: {
				'test-collection-b': [
					{ fieldKey: 'test-field-related-a', whenCase: [0] },
					{ fieldKey: 'test-field-related-b', whenCase: [1] },
				],
				'test-collection-c': [],
			},
		},
	]);
});

test('Limits the rows of a versioned node to the live and shadow permissions', () => {
	const ast: DeepPartial<AST> = {
		name: 'articles',
		cases: [],
		children: [
			{ fieldKey: 'title', whenCase: [] },
			{ fieldKey: 'body', whenCase: [] },
			{ type: 'version', fieldKey: 'directus_version.id' },
		],
		versioned: true,
	};

	const rules = toAccess([
		{ collection: 'articles', permissions: {}, fields: ['*'] },
		{
			collection: 'directus_shadow_articles',
			permissions: { version_user_created: { _eq: 'user' } },
			fields: ['title'],
		},
	]).read;

	injectCases(ast as AST, rules, schema);

	expect(ast.cases).toEqual([
		{ _and: [{}, { version_type: { _eq: 'published' } }] },
		{ _and: [{ version_user_created: { _eq: 'user' } }, { version_type: { _neq: 'published' } }] },
	]);

	// Fields the shadow permissions don't allow are only returned for live rows
	expect(ast.children).toEqual([
		{ fieldKey: 'title', whenCase: [0, 1] },
		{ fieldKey: 'body', whenCase: [0] },
		{ type: 'version', fieldKey: 'directus_version.id' },
	]);
});

test('Limits fields the live permissions allow on every row, but the shadow permissions do not', () => {
	const ast: DeepPartial<AST> = {
		name: 'articles',
		cases: [],
		children: [
			{ fieldKey: 'id', whenCase: [] },
			{ fieldKey: 'title', whenCase: [] },
			{ fieldKey: 'body', whenCase: [] },
		],
		versioned: true,
	};

	const rules = toAccess([
		{ collection: 'articles', fields: ['*'] },
		{ collection: 'articles', permissions: { author: { _eq: 'user' } }, fields: ['body'] },
		{
			collection: 'directus_shadow_articles',
			permissions: { version_user_created: { _eq: 'user' } },
			fields: ['id'],
		},
	]).read;

	injectCases(ast as AST, rules, schema);

	expect(ast.cases).toEqual([
		{ version_type: { _eq: 'published' } },
		{ _and: [{ author: { _eq: 'user' } }, { version_type: { _eq: 'published' } }] },
		{ _and: [{ version_user_created: { _eq: 'user' } }, { version_type: { _neq: 'published' } }] },
	]);

	// Full access on the live rows doesn't skip the case/when, it would return the fields on the version rows
	expect(ast.children).toEqual([
		{ fieldKey: 'id', whenCase: [0, 2] },
		{ fieldKey: 'title', whenCase: [0] },
		{ fieldKey: 'body', whenCase: [0, 1] },
	]);
});

test('Excludes the version rows of a versioned node without shadow permissions', () => {
	const ast: DeepPartial<AST> = {
		name: 'articles',
		cases: [],
		children: [{ fieldKey: 'title', whenCase: [] }],
		versioned: true,
	};

	const rules = toAccess([
		{ collection: 'articles', permissions: { status: { _eq: 'published' } }, fields: ['title'] },
	]).read;

	injectCases(ast as AST, rules, schema);

	expect(ast.cases).toEqual([{ _and: [{ status: { _eq: 'published' } }, { version_type: { _eq: 'published' } }] }]);

	expect(ast.children).toEqual([{ fieldKey: 'title', whenCase: [0] }]);
});

test('Uses the shadow permissions of versioned nested nodes', () => {
	const ast: DeepPartial<AST> = {
		name: 'articles',
		cases: [],
		children: [
			{
				type: 'm2o',
				fieldKey: 'author',
				whenCase: [],
				relation: { related_collection: 'authors' },
				children: [{ fieldKey: 'name', whenCase: [] }],
				versioned: true,
			},
		],
		versioned: true,
	};

	const rules = toAccess([
		{ collection: 'articles', permissions: {}, fields: ['*'] },
		{ collection: 'authors', permissions: {}, fields: ['*'] },
		{ collection: 'directus_shadow_authors', permissions: {}, fields: ['*'] },
	]).read;

	injectCases(ast as AST, rules, schema);

	expect((ast.children![0] as any).cases).toEqual([
		{ _and: [{}, { version_type: { _eq: 'published' } }] },
		{ _and: [{}, { version_type: { _neq: 'published' } }] },
	]);

	expect((ast.children![0] as any).children).toEqual([{ fieldKey: 'name', whenCase: [] }]);
});
