import { SchemaBuilder } from '@directus/schema-builder';
import type { DeepPartial, Query, SchemaOverview } from '@directus/types';
import { beforeEach, describe, expect, it, test, vi } from 'vitest';
import type { AST, FieldNode, FunctionFieldNode, NestedCollectionNode } from '../../../../types/ast.js';
import { getVersionedQueryShadows } from '../../../../versioning/query.js';
import type { Context } from '../../../types.js';
import { addPathToFieldMap, collectionsInFieldMap, type FieldsByPath, getFieldsByPath } from './fields-by-path.js';

vi.mock('../../../../versioning/query.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('../../../../versioning/query.js')>()),
	getVersionedQueryShadows: vi.fn(),
}));

beforeEach(() => {
	vi.mocked(getVersionedQueryShadows).mockReset().mockReturnValue(new Map());
});

type GroupEntries = Map<string, { collection: string; fields: Set<string> }>;

/**
 * Split the field map by group, to compare the paths of each group
 */
function splitGroups(fieldMap: FieldsByPath) {
	const groups: { action: GroupEntries; read: GroupEntries } = { action: new Map(), read: new Map() };

	for (const [path, { collection, action, read }] of fieldMap) {
		if (action) groups.action.set(path, { collection, fields: action });
		if (read) groups.read.set(path, { collection, fields: read });
	}

	return groups;
}

describe('addPathToFieldMap', () => {
	test('adds the path with an empty set for the group', () => {
		const fieldMap: FieldsByPath = new Map();

		addPathToFieldMap(fieldMap, 'action', ['comments'], 'comments');

		expect(fieldMap).toEqual(new Map([['comments', { collection: 'comments', action: new Set() }]]));
	});

	test('keeps the fields of the existing path', () => {
		const fieldMap: FieldsByPath = new Map();

		addPathToFieldMap(fieldMap, 'action', ['author'], 'authors').add('name');
		addPathToFieldMap(fieldMap, 'action', ['author'], 'authors');

		expect(fieldMap).toEqual(new Map([['author', { collection: 'authors', action: new Set(['name']) }]]));
	});

	test.each(['action', 'read'] as const)('adds the field to the path in group %s', (group) => {
		const fieldMap: FieldsByPath = new Map();

		addPathToFieldMap(fieldMap, group, ['author'], 'authors').add('name');
		addPathToFieldMap(fieldMap, group, ['author'], 'authors').add('email');

		expect(fieldMap).toEqual(new Map([['author', { collection: 'authors', [group]: new Set(['name', 'email']) }]]));
	});

	test('keeps the groups apart on the same path', () => {
		const fieldMap: FieldsByPath = new Map();

		addPathToFieldMap(fieldMap, 'action', ['author'], 'authors').add('name');
		addPathToFieldMap(fieldMap, 'read', ['author'], 'authors');

		expect(fieldMap).toEqual(
			new Map([['author', { collection: 'authors', action: new Set(['name']), read: new Set() }]]),
		);
	});

	test('throws when the existing path has a different collection', () => {
		const fieldMap: FieldsByPath = new Map();

		addPathToFieldMap(fieldMap, 'action', [], 'articles').add('title');

		expect(() => addPathToFieldMap(fieldMap, 'read', [], 'other')).toThrow(
			'Query path "" resolves to collection "other", but is already mapped to "articles"',
		);
	});
});

test('collectionsInFieldMap returns the collections of all paths', () => {
	const fieldMap: FieldsByPath = new Map();

	addPathToFieldMap(fieldMap, 'read', [], 'articles');
	addPathToFieldMap(fieldMap, 'action', ['author'], 'authors');
	addPathToFieldMap(fieldMap, 'read', ['editor'], 'authors');

	expect(collectionsInFieldMap(fieldMap)).toEqual(['articles', 'authors']);
});

test('collectionsInFieldMap includes shadow tables', () => {
	const fieldMap: FieldsByPath = new Map([
		['', { collection: 'articles', read: new Set() }],
		['directus_shadow_articles', { collection: 'directus_shadow_articles', shadow: true, read: new Set() }],
	]);

	expect(collectionsInFieldMap(fieldMap)).toEqual(['articles', 'directus_shadow_articles']);
});

describe('getFieldsByPath', () => {
	test('Extracts fields from children and query', () => {
		const ast: DeepPartial<AST> = {
			type: 'root',
			name: 'articles',
			query: {
				sort: ['-publish_date'],
				filter: {
					_and: [
						{
							categories: {
								_some: {
									name: {
										_eq: 'Recipes',
									},
								},
							},
						},
						{
							status: {
								_eq: 'published',
							},
						},
					],
				},
			},
			children: [
				{ type: 'field', fieldKey: 'title', name: 'title' },
				{
					type: 'm2o',
					fieldKey: 'author',
					children: [
						{
							type: 'field',
							fieldKey: 'name',
							name: 'name',
						},
					],
					relation: {
						related_collection: 'authors',
						field: 'author',
					},
					query: {},
				},
				{
					type: 'a2o',
					fieldKey: 'item',
					names: ['headings', 'paragraphs'],
					children: {
						headings: [{ type: 'field', fieldKey: 'text', name: 'text' }],
						paragraphs: [{ type: 'field', fieldKey: 'body', name: 'body' }],
					},
					query: {
						headings: {
							filter: {
								status: {
									_eq: 'published',
								},
							},
						},
						paragraphs: {},
					},
					relation: {
						field: 'item',
					},
				},
			],
		};

		const schema: DeepPartial<SchemaOverview> = {
			relations: [
				{
					collection: 'categories',
					field: 'article',
					related_collection: 'articles',
					meta: {
						one_field: 'categories',
					},
				},
			],
		};

		const fieldMap = getFieldsByPath(ast as AST, { schema } as Context);

		const expectedRead = new Map([
			['', { collection: 'articles', fields: new Set(['status', 'categories', 'publish_date']) }],
			['categories', { collection: 'categories', fields: new Set(['name']) }],
			['item:headings', { collection: 'headings', fields: new Set(['status']) }],
		]);

		const expectedAction = new Map([
			[
				'',
				{
					collection: 'articles',
					fields: new Set(['title', 'author', 'item']),
				},
			],
			['author', { collection: 'authors', fields: new Set(['name']) }],
			['item:headings', { collection: 'headings', fields: new Set(['text']) }],
			['item:paragraphs', { collection: 'paragraphs', fields: new Set(['body']) }],
		]);

		expect(splitGroups(fieldMap).read).toEqual(expectedRead);
		expect(splitGroups(fieldMap).action).toEqual(expectedAction);
	});

	function extract(
		collection: string,
		children: (NestedCollectionNode | FieldNode | FunctionFieldNode)[],
		schema: SchemaOverview,
	) {
		return getFieldsByPath({ type: 'root', name: collection, children, query: {}, cases: [] }, { schema } as Context);
	}

	function createFieldMap({ read, action }: { read?: GroupEntries; action?: GroupEntries } = {}) {
		return { read: new Map(read), action: new Map(action) };
	}

	describe('Global', () => {
		it('Creates FieldsByPath entry for passed collection', () => {
			const fieldMap = extract('test-collection', [], {} as SchemaOverview);

			expect(splitGroups(fieldMap)).toEqual(
				createFieldMap({ action: new Map([['', { collection: 'test-collection', fields: new Set() }]]) }),
			);
		});
	});

	describe('a2o', () => {
		it('Extracts children for each related collection with the prefixed path', () => {
			const children: Partial<NestedCollectionNode>[] = [
				{
					type: 'a2o',
					fieldKey: 'test-a2o-a',
					names: ['test-collection-a', 'test-collection-b'],
					children: {
						'test-collection-a': [{ type: 'field', fieldKey: 'test-field-key-a', name: 'test-field-name-a' }],
						'test-collection-b': [{ type: 'field', fieldKey: 'test-field-key-b', name: 'test-field-name-b' }],
					},
					relation: {
						field: 'test-a2o-a',
					},
					query: {
						'test-collection-a': {
							filter: {
								'test-filter-field-a': {
									_eq: 'irrelevant',
								},
							},
						},
						'test-collection-b': {},
					},
				},
			] as unknown as Partial<NestedCollectionNode>[];

			const fieldMap = extract('test-collection', children as NestedCollectionNode[], new SchemaBuilder().build());

			expect(splitGroups(fieldMap)).toEqual(
				createFieldMap({
					action: new Map([
						['', { collection: 'test-collection', fields: new Set(['test-a2o-a']) }],
						[
							'test-a2o-a:test-collection-a',
							{ collection: 'test-collection-a', fields: new Set(['test-field-name-a']) },
						],
						[
							'test-a2o-a:test-collection-b',
							{ collection: 'test-collection-b', fields: new Set(['test-field-name-b']) },
						],
					]),
					read: new Map([
						[
							'test-a2o-a:test-collection-a',
							{ collection: 'test-collection-a', fields: new Set(['test-filter-field-a']) },
						],
					]),
				}),
			);
		});

		it('Extracts fields used in query', () => {
			const children: Partial<NestedCollectionNode>[] = [
				{
					type: 'a2o',
					fieldKey: 'test-a2o-a',
					names: ['test-collection-a', 'test-collection-b'],
					children: {
						'test-collection-a': [{ type: 'field', fieldKey: 'test-field-key-a', name: 'test-field-name-a' }],
						'test-collection-b': [{ type: 'field', fieldKey: 'test-field-key-b', name: 'test-field-name-b' }],
					},
					relation: {
						field: 'test-a2o-a',
					},
					query: { 'test-collection-a': {}, 'test-collection-b': {} },
				},
				{
					type: 'a2o',
					fieldKey: 'test-a2o-b',
					names: ['test-collection-a', 'test-collection-c'],
					children: {
						'test-collection-a': [{ type: 'field', fieldKey: 'test-field-key-a2', name: 'test-field-name-a2' }],
						'test-collection-c': [{ type: 'field', fieldKey: 'test-field-key-c', name: 'test-field-name-c' }],
					},
					relation: {
						field: 'test-a2o-b',
					},
					query: { 'test-collection-a': {}, 'test-collection-c': {} },
				},
			] as unknown as Partial<NestedCollectionNode>[];

			const fieldMap = extract('test-collection', children as NestedCollectionNode[], {} as SchemaOverview);

			expect(splitGroups(fieldMap)).toEqual(
				createFieldMap({
					action: new Map([
						['', { collection: 'test-collection', fields: new Set(['test-a2o-a', 'test-a2o-b']) }],
						[
							'test-a2o-a:test-collection-a',
							{ collection: 'test-collection-a', fields: new Set(['test-field-name-a']) },
						],
						[
							'test-a2o-a:test-collection-b',
							{ collection: 'test-collection-b', fields: new Set(['test-field-name-b']) },
						],
						[
							'test-a2o-b:test-collection-a',
							{ collection: 'test-collection-a', fields: new Set(['test-field-name-a2']) },
						],
						[
							'test-a2o-b:test-collection-c',
							{ collection: 'test-collection-c', fields: new Set(['test-field-name-c']) },
						],
					]),
				}),
			);
		});
	});

	describe('m2o', () => {
		it('Extract children with correct path', () => {
			const children: DeepPartial<NestedCollectionNode>[] = [
				{
					type: 'm2o',
					fieldKey: 'test-m2o-a',
					relation: {
						field: 'test-m2o-a',
						related_collection: 'test-related-collection-a',
					},
					query: {},
					children: [
						{ type: 'field', fieldKey: 'test-field-key-a', name: 'test-field-name-a' },
						{ type: 'field', fieldKey: 'test-field-key-b', name: 'test-field-name-b' },
					],
				},
				{
					type: 'm2o',
					fieldKey: 'test-m2o-b',
					relation: {
						field: 'test-m2o-b',
						related_collection: 'test-related-collection-b',
					},
					query: {},
					children: [
						{ type: 'field', fieldKey: 'test-field-key-a', name: 'test-field-name-a' },
						{ type: 'field', fieldKey: 'test-field-key-b', name: 'test-field-name-b' },
					],
				},
			];

			const fieldMap = extract('test-collection', children as NestedCollectionNode[], {} as SchemaOverview);

			expect(splitGroups(fieldMap)).toEqual(
				createFieldMap({
					action: new Map([
						['', { collection: 'test-collection', fields: new Set(['test-m2o-a', 'test-m2o-b']) }],
						[
							'test-m2o-a',
							{ collection: 'test-related-collection-a', fields: new Set(['test-field-name-a', 'test-field-name-b']) },
						],
						[
							'test-m2o-b',
							{ collection: 'test-related-collection-b', fields: new Set(['test-field-name-a', 'test-field-name-b']) },
						],
					]),
				}),
			);
		});

		it('Extracts fields used in query', () => {
			const children: DeepPartial<NestedCollectionNode>[] = [
				{
					type: 'm2o',
					fieldKey: 'test-m2o-a',
					relation: {
						field: 'test-m2o-a',
						related_collection: 'test-related-collection-a',
					},
					children: [{ type: 'field', fieldKey: 'test-field-key-a', name: 'test-field-name-a' }],
					query: {
						filter: {
							'test-filter-field-a': {
								_eq: 'hi',
							},
						},
					},
				},
			];

			const fieldMap = extract('test-collection', children as NestedCollectionNode[], new SchemaBuilder().build());

			expect(splitGroups(fieldMap)).toEqual(
				createFieldMap({
					action: new Map([
						['', { collection: 'test-collection', fields: new Set(['test-m2o-a']) }],
						['test-m2o-a', { collection: 'test-related-collection-a', fields: new Set(['test-field-name-a']) }],
					]),
					read: new Map([
						['test-m2o-a', { collection: 'test-related-collection-a', fields: new Set(['test-filter-field-a']) }],
					]),
				}),
			);
		});
	});

	describe('o2m', () => {
		it('Extract children with correct path', () => {
			const children: DeepPartial<NestedCollectionNode>[] = [
				{
					type: 'o2m',
					fieldKey: 'test-o2m-a',
					relation: {
						collection: 'test-related-collection-a',
						meta: {
							one_field: 'test-o2m-a',
						},
					},
					query: {},
					children: [
						{ type: 'field', fieldKey: 'test-field-key-a', name: 'test-field-name-a' },
						{ type: 'field', fieldKey: 'test-field-key-b', name: 'test-field-name-b' },
					],
				},
				{
					type: 'o2m',
					fieldKey: 'test-o2m-b',
					relation: {
						collection: 'test-related-collection-b',
						meta: {
							one_field: 'test-o2m-b',
						},
					},
					query: {},
					children: [
						{ type: 'field', fieldKey: 'test-field-key-a', name: 'test-field-name-a' },
						{ type: 'field', fieldKey: 'test-field-key-b', name: 'test-field-name-b' },
					],
				},
			];

			const fieldMap = extract('test-collection', children as NestedCollectionNode[], {} as SchemaOverview);

			expect(splitGroups(fieldMap)).toEqual(
				createFieldMap({
					action: new Map([
						['', { collection: 'test-collection', fields: new Set(['test-o2m-a', 'test-o2m-b']) }],
						[
							'test-o2m-a',
							{ collection: 'test-related-collection-a', fields: new Set(['test-field-name-a', 'test-field-name-b']) },
						],
						[
							'test-o2m-b',
							{ collection: 'test-related-collection-b', fields: new Set(['test-field-name-a', 'test-field-name-b']) },
						],
					]),
				}),
			);
		});

		it('Extracts fields used in query', () => {
			const children: DeepPartial<NestedCollectionNode>[] = [
				{
					type: 'o2m',
					fieldKey: 'test-o2m-a',
					relation: {
						collection: 'test-related-collection-a',
						meta: {
							one_field: 'test-o2m-a',
						},
					},
					children: [{ type: 'field', fieldKey: 'test-field-key-a', name: 'test-field-name-a' }],
					query: {
						sort: ['-test-sort-field-a'],
					},
				},
			];

			const fieldMap = extract('test-collection', children as NestedCollectionNode[], new SchemaBuilder().build());

			expect(splitGroups(fieldMap)).toEqual(
				createFieldMap({
					action: new Map([
						['', { collection: 'test-collection', fields: new Set(['test-o2m-a']) }],
						['test-o2m-a', { collection: 'test-related-collection-a', fields: new Set(['test-field-name-a']) }],
					]),
					read: new Map([
						['test-o2m-a', { collection: 'test-related-collection-a', fields: new Set(['test-sort-field-a']) }],
					]),
				}),
			);
		});
	});

	describe('functionField', () => {
		it('Adds basic function field to field set', () => {
			const children: (NestedCollectionNode | FieldNode | FunctionFieldNode)[] = [
				{
					type: 'functionField',
					fieldKey: 'year(test-field-key-a)',
					name: 'test-field-name-a',
					query: {},
					relatedCollection: 'test-related-collection',
				},
			] as FunctionFieldNode[];

			const fieldMap = extract('test-collection', children, {} as SchemaOverview);

			expect(splitGroups(fieldMap)).toEqual(
				createFieldMap({
					action: new Map([
						['', { collection: 'test-collection', fields: new Set(['test-field-name-a']) }],
						['test-field-name-a', { collection: 'test-related-collection', fields: new Set([]) }],
					]),
				}),
			);
		});

		it('Does not add the parent collection for json functions', () => {
			const children = [
				{
					type: 'functionField',
					fieldKey: 'json(metadata, color)',
					name: 'json(metadata, color)',
					query: {},
					relatedCollection: 'test-collection',
				},
			] as FunctionFieldNode[];

			const fieldMap = extract('test-collection', children, {} as SchemaOverview);

			expect(splitGroups(fieldMap)).toEqual(
				createFieldMap({
					action: new Map([['', { collection: 'test-collection', fields: new Set(['metadata']) }]]),
				}),
			);
		});
	});

	describe('field', () => {
		it('Adds basic fields to field set', () => {
			const children: (NestedCollectionNode | FieldNode | FunctionFieldNode)[] = [
				{ type: 'field', fieldKey: 'test-field-key-a', name: 'test-field-name-a' },
				{ type: 'field', fieldKey: 'test-field-key-b', name: 'test-field-name-b' },
			] as FieldNode[];

			const fieldMap = extract('test-collection', children, {} as SchemaOverview);

			expect(splitGroups(fieldMap)).toEqual(
				createFieldMap({
					action: new Map([
						['', { collection: 'test-collection', fields: new Set(['test-field-name-a', 'test-field-name-b']) }],
					]),
				}),
			);
		});

		it('Strips functions from field keys', () => {
			const children: (NestedCollectionNode | FieldNode | FunctionFieldNode)[] = [
				{ type: 'field', fieldKey: 'someFn(test-field-key-a)', name: 'test-field-name-a' },
			] as FieldNode[];

			const fieldMap = extract('test-collection', children, {} as SchemaOverview);

			expect(splitGroups(fieldMap)).toEqual(
				createFieldMap({
					action: new Map([['', { collection: 'test-collection', fields: new Set(['test-field-name-a']) }]]),
				}),
			);
		});
	});

	describe('aliases', () => {
		const schema = {
			relations: [
				{ collection: 'articles', field: 'author', related_collection: 'secrets' },
				{ collection: 'articles', field: 'writer', related_collection: 'writers' },
				{ collection: 'articles', field: 'hidden', related_collection: 'vault' },
				{ collection: 'comments', field: 'article', related_collection: 'articles', meta: { one_field: 'comments' } },
			],
		} as unknown as SchemaOverview;

		test('keeps a relational count aliased as a filtered m2o apart from it', () => {
			const children = [
				{
					type: 'functionField',
					fieldKey: 'author',
					name: 'count(comments)',
					query: {},
					relatedCollection: 'comments',
				},
			] as FunctionFieldNode[];

			const fieldMap = getFieldsByPath(
				{
					type: 'root',
					name: 'articles',
					children,
					query: { filter: { author: { email: { _starts_with: 'alice' } } } },
					cases: [],
				},
				{ schema } as Context,
			);

			expect(fieldMap).toEqual(
				new Map([
					['', { collection: 'articles', action: new Set(['comments']), read: new Set(['author']) }],
					['comments', { collection: 'comments', action: new Set() }],
					['author', { collection: 'secrets', read: new Set(['email']) }],
				]),
			);
		});

		test('keeps an m2o aliased as another filtered m2o apart from it', () => {
			const children = [
				{
					type: 'm2o',
					fieldKey: 'writer',
					relation: { collection: 'articles', field: 'hidden', related_collection: 'vault' },
					children: [{ type: 'field', fieldKey: 'email', name: 'email' }],
					query: {},
				},
			] as unknown as NestedCollectionNode[];

			const fieldMap = getFieldsByPath(
				{
					type: 'root',
					name: 'articles',
					children,
					query: { filter: { writer: { id: { _nnull: true } } } },
					cases: [],
				},
				{ schema } as Context,
			);

			expect(fieldMap).toEqual(
				new Map([
					['', { collection: 'articles', action: new Set(['hidden']), read: new Set(['writer']) }],
					['hidden', { collection: 'vault', action: new Set(['email']) }],
					['writer', { collection: 'writers', read: new Set(['id']) }],
				]),
			);
		});
	});

	describe('version fields', () => {
		const schema: DeepPartial<SchemaOverview> = {
			relations: [{ collection: 'articles', field: 'author', related_collection: 'authors' }],
		};

		test('adds version system fields to the groups of versioned levels', () => {
			const ast = {
				type: 'root',
				name: 'articles',
				versioned: true,
				query: {
					filter: { directus_version: { type: { _eq: 'draft' } } },
					sort: ['-directus_version.date_updated'],
				},
				children: [
					{ type: 'field', name: 'title', fieldKey: 'title', whenCase: [] },
					{ type: 'version', fieldKey: 'directus_version.name' },
				],
				cases: [],
			} as unknown as AST;

			const fieldMap = getFieldsByPath(ast, { schema } as Context);

			expect(fieldMap).toEqual(
				new Map([
					[
						'',
						{
							collection: 'articles',
							action: new Set(['title', 'directus_version.name']),
							read: new Set(['directus_version.type', 'directus_version.date_updated']),
						},
					],
				]),
			);
		});

		test('requires read access to related collections whose version system fields are filtered on', () => {
			const ast = {
				type: 'root',
				name: 'articles',
				versioned: true,
				query: { filter: { author: { directus_version: { name: { _eq: 'Draft' } } } } },
				children: [],
				cases: [],
			} as unknown as AST;

			const fieldMap = getFieldsByPath(ast, { schema } as Context);

			expect(splitGroups(fieldMap).read).toEqual(
				new Map([
					['', { collection: 'articles', fields: new Set(['author']) }],
					['author', { collection: 'authors', fields: new Set(['directus_version.name']) }],
				]),
			);
		});

		test('rejects version system fields that do not exist', () => {
			const ast = {
				type: 'root',
				name: 'articles',
				versioned: true,
				query: { filter: { author: { directus_version: { nope: { _eq: 1 } } } } },
				children: [],
				cases: [],
			} as unknown as AST;

			expect(() => getFieldsByPath(ast, { schema } as Context)).toThrow(
				'You don\'t have permission to access field "directus_version.nope" in collection "authors" or it does not exist. Queried in "author".',
			);

			expect(getVersionedQueryShadows).not.toHaveBeenCalled();
		});

		test('adds the shadow tables of versioned levels as read entries below the level', () => {
			const ast = {
				type: 'root',
				name: 'articles',
				versioned: true,
				query: { filter: { author: { name: { _eq: 'Jane' } } } },
				children: [
					{
						type: 'm2o',
						fieldKey: 'author',
						versioned: true,
						relation: { field: 'author', related_collection: 'authors' },
						query: {},
						children: [],
						cases: [],
					},
					{
						type: 'm2o',
						fieldKey: 'category',
						relation: { field: 'category', related_collection: 'categories' },
						query: {},
						children: [],
						cases: [],
					},
				],
				cases: [],
			} as unknown as AST;

			vi.mocked(getVersionedQueryShadows).mockImplementation((collection) =>
				collection === 'articles'
					? new Map([
							['directus_shadow_articles', new Set(['author'])],
							['directus_shadow_authors', new Set(['name'])],
						])
					: new Map([['directus_shadow_authors', new Set()]]),
			);

			const fieldMap = getFieldsByPath(ast, { schema } as Context);

			expect(getVersionedQueryShadows).toHaveBeenCalledTimes(2);

			expect([...fieldMap].filter(([, entry]) => entry.shadow)).toEqual([
				[
					'directus_shadow_articles',
					{ collection: 'directus_shadow_articles', shadow: true, read: new Set(['author']) },
				],
				['directus_shadow_authors', { collection: 'directus_shadow_authors', shadow: true, read: new Set(['name']) }],
				['author.directus_shadow_authors', { collection: 'directus_shadow_authors', shadow: true, read: new Set() }],
			]);
		});

		test('throws when a field of the level has the path of a shadow table', () => {
			const ast = {
				type: 'root',
				name: 'articles',
				versioned: true,
				query: {},
				children: [
					{
						type: 'functionField',
						name: 'count(directus_shadow_articles)',
						fieldKey: 'directus_shadow_articles',
						relatedCollection: 'others',
						whenCase: [],
					},
				],
				cases: [],
			} as unknown as AST;

			vi.mocked(getVersionedQueryShadows).mockReturnValue(new Map([['directus_shadow_articles', new Set()]]));

			expect(() => getFieldsByPath(ast, { schema } as Context)).toThrow(
				'Query path "directus_shadow_articles" resolves to collection "directus_shadow_articles", but is already mapped to "others"',
			);
		});

		test('treats directus_version as a field on levels that are not versioned', () => {
			const ast = {
				type: 'root',
				name: 'articles',
				query: { filter: { directus_version: { name: { _eq: 'Draft' } } } },
				children: [],
				cases: [],
			} as unknown as AST;

			const fieldMap = getFieldsByPath(ast, { schema } as Context);

			expect(splitGroups(fieldMap).read).toEqual(
				new Map([['', { collection: 'articles', fields: new Set(['directus_version', 'name']) }]]),
			);
		});
	});

	describe('query fields', () => {
		test('Appends paths used in query to FieldsByPath', () => {
			const query: Query = {
				filter: {
					author: {
						_eq: 1,
					},
				},
				sort: ['id'],
			};

			const schema: DeepPartial<SchemaOverview> = { relations: [] };

			const fieldMap = getFieldsByPath({ type: 'root', name: 'test-collection', query, children: [], cases: [] }, {
				schema,
			} as Context);

			expect(splitGroups(fieldMap).read).toEqual(
				new Map([['', { collection: 'test-collection', fields: new Set(['author', 'id']) }]]),
			);
		});

		test('Appends nested paths based on m2o relational information', () => {
			const query: Query = {
				filter: {
					author: {
						name: {
							_eq: 'Rijk',
						},
					},
				},
				sort: ['id'],
			};

			const schema: DeepPartial<SchemaOverview> = {
				relations: [
					{
						collection: 'test-collection',
						field: 'author',
						related_collection: 'test-collection-authors',
					},
				],
			};

			const fieldMap = getFieldsByPath({ type: 'root', name: 'test-collection', query, children: [], cases: [] }, {
				schema,
			} as Context);

			expect(splitGroups(fieldMap).read).toEqual(
				new Map([
					['', { collection: 'test-collection', fields: new Set(['author', 'id']) }],
					['author', { collection: 'test-collection-authors', fields: new Set(['name']) }],
				]),
			);
		});

		test('Appends nested paths based on o2m relational information', () => {
			const query: Query = {
				filter: {
					categories: {
						_some: {
							name: {
								_eq: 'recipe',
							},
						},
					},
				},
				sort: ['id'],
			};

			const schema: DeepPartial<SchemaOverview> = {
				relations: [
					{
						collection: 'test-collection-categories',
						field: 'article',
						related_collection: 'test-collection',
						meta: {
							one_field: 'categories',
						},
					},
				],
			};

			const fieldMap = getFieldsByPath({ type: 'root', name: 'test-collection', query, children: [], cases: [] }, {
				schema,
			} as Context);

			expect(splitGroups(fieldMap).read).toEqual(
				new Map([
					['', { collection: 'test-collection', fields: new Set(['categories', 'id']) }],
					['categories', { collection: 'test-collection-categories', fields: new Set(['name']) }],
				]),
			);
		});

		test('Appends nested paths based on collection scope in a2o filter', () => {
			const query: Query = {
				filter: {
					'item:headings': {
						title: {
							_eq: 'Hello World',
						},
					},
				},
			};

			const schema: DeepPartial<SchemaOverview> = {
				relations: [],
			};

			const fieldMap = getFieldsByPath({ type: 'root', name: 'test-collection', query, children: [], cases: [] }, {
				schema,
			} as Context);

			expect(splitGroups(fieldMap).read).toEqual(
				new Map([
					['', { collection: 'test-collection', fields: new Set(['item']) }],
					['item:headings', { collection: 'headings', fields: new Set(['title']) }],
				]),
			);
		});

		test('All together now', () => {
			const query: Query = {
				filter: {
					_or: [
						{
							'item:headings': {
								categories: {
									_some: {
										created_by: {
											name: {
												_eq: 'Rijk',
											},
										},
									},
								},
							},
						},
						{
							'item:headings': {
								status: {
									_eq: 'published',
								},
							},
						},
					],
				},
			};

			const schema: DeepPartial<SchemaOverview> = {
				relations: [
					{
						collection: 'categories',
						field: 'heading',
						related_collection: 'headings',
						meta: {
							one_field: 'categories',
						},
					},
					{
						collection: 'categories',
						field: 'created_by',
						related_collection: 'authors',
					},
				],
			};

			const fieldMap = getFieldsByPath({ type: 'root', name: 'test-collection', query, children: [], cases: [] }, {
				schema,
			} as Context);

			expect(splitGroups(fieldMap).read).toEqual(
				new Map([
					['', { collection: 'test-collection', fields: new Set(['item']) }],
					['item:headings', { collection: 'headings', fields: new Set(['categories', 'status']) }],
					['item:headings.categories', { collection: 'categories', fields: new Set(['created_by']) }],
					['item:headings.categories.created_by', { collection: 'authors', fields: new Set(['name']) }],
				]),
			);
		});

		test.each([
			['o2m', '$FOLLOW(links, article_id)', 'links'],
			['o2a', '$FOLLOW(blocks, item, collection)', 'blocks'],
		])('Appends nested paths based on implicit %s $FOLLOW relation', (_, follow, relatedCollection) => {
			const query: Query = {
				filter: {
					[follow]: {
						_some: {
							title: {
								_eq: 'Hello World',
							},
						},
					},
				},
			};

			const schema: DeepPartial<SchemaOverview> = { relations: [] };

			const fieldMap = getFieldsByPath({ type: 'root', name: 'articles', query, children: [], cases: [] }, {
				schema,
			} as Context);

			expect(splitGroups(fieldMap).read).toEqual(
				new Map([
					['', { collection: 'articles', fields: new Set() }],
					[follow, { collection: relatedCollection, fields: new Set(['title']) }],
				]),
			);
		});
	});
});
