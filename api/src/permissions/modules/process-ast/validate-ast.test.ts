import { CollectionInactiveError, ForbiddenError } from '@directus/errors';
import { SchemaBuilder } from '@directus/schema-builder';
import type { Accountability, SchemaOverview } from '@directus/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { AST } from '../../../types/ast.js';
import { fetchPermissions } from '../../lib/fetch-permissions.js';
import { fetchPolicies } from '../../lib/fetch-policies.js';
import type { Context } from '../../types.js';
import { validateAst } from './validate-ast.js';

vi.mock('../../lib/fetch-policies.js');
vi.mock('../../lib/fetch-permissions.js');

vi.mock('../../../services/permissions.js', () => ({
	PermissionsService: vi.fn(),
}));

vi.mock('../../../services/access.js', () => ({
	AccessService: vi.fn(),
}));

beforeEach(() => {
	vi.clearAllMocks();

	vi.mocked(fetchPolicies).mockResolvedValue([]);
	vi.mocked(fetchPermissions).mockResolvedValue([]);
});

test('Returns AST unmodified if accountability is null', async () => {
	const schema = new SchemaBuilder()
		.collection('test-collection', (c) => {
			c.field('id').id();
		})
		.build();

	const ast = { type: 'root', name: 'test-collection', query: {}, children: [] } as unknown as AST;
	const accountability = null;

	const output = await validateAst({ action: 'read', accountability, ast }, { schema } as Context);

	expect(output).toBe(ast);
});

test('Returns AST unmodified and unverified is current user is admin', async () => {
	const schema = new SchemaBuilder()
		.collection('test-collection', (c) => {
			c.field('id').id();
		})
		.build();

	const ast = { type: 'root', name: 'test-collection', query: {}, children: [] } as unknown as AST;
	const accountability = { user: null, roles: [], admin: true } as unknown as Accountability;

	const output = await validateAst({ accountability, action: 'read', ast }, { schema } as Context);

	expect(output).toBe(ast);
});

test('Validates all paths existence in AST if accountability is null', async () => {
	const ast = { type: 'root', name: 'test-collection', query: {}, children: [] } as unknown as AST;
	const schema = new SchemaBuilder().build();
	const accountability = null;

	await expect(async () =>
		validateAst({ action: 'read', accountability, ast }, { schema } as Context),
	).rejects.toThrowError(ForbiddenError);
});

test('Validates all paths existence in AST if current user is admin', async () => {
	const ast = { type: 'root', name: 'test-collection', query: {}, children: [] } as unknown as AST;
	const schema = new SchemaBuilder().build();
	const accountability = { admin: true } as unknown as Accountability;

	await expect(async () =>
		validateAst({ action: 'read', accountability, ast }, { schema } as Context),
	).rejects.toThrowError(ForbiddenError);
});

test('Validates all paths in AST and throws if no permissions match', async () => {
	const schema = new SchemaBuilder()
		.collection('test-collection', (c) => {
			c.field('id').id();
		})
		.build();

	const ast = { type: 'root', name: 'test-collection', query: {}, children: [] } as unknown as AST;
	const accountability = { user: null, roles: [] } as unknown as Accountability;

	vi.mocked(fetchPolicies).mockResolvedValue(['test-policy-1']);

	await expect(
		async () => await validateAst({ action: 'read', ast, accountability }, { schema } as Context),
	).rejects.toThrowError(ForbiddenError);

	expect(fetchPermissions).toHaveBeenCalledWith(
		{
			accountability,
			action: 'read',
			policies: ['test-policy-1'],
			collections: ['test-collection'],
		},
		{
			schema,
		},
	);
});

test('Injects permission cases for the provided AST', async () => {
	const ast = {
		type: 'root',
		name: 'test-collection',
		query: {},
		children: [
			{
				type: 'field',
				fieldKey: 'test-field-a',
				name: 'test-field-a',
			},
		],
	} as unknown as AST;

	const schema = new SchemaBuilder()
		.collection('test-collection', (c) => {
			c.field('test-field-a').id();
		})
		.build();

	const accountability = { user: null, roles: [] } as unknown as Accountability;

	vi.mocked(fetchPolicies).mockResolvedValue(['test-policy-1']);

	vi.mocked(fetchPermissions).mockResolvedValue([
		{
			policy: 'test-policy-1',
			collection: 'test-collection',
			action: 'read',
			fields: ['*'],
			permissions: { status: { _eq: 'published' } },
			validation: null,
			presets: null,
		},
	]);

	await validateAst({ ast, action: 'read', accountability }, { schema } as Context);

	expect(ast).toEqual({
		type: 'root',
		name: 'test-collection',
		query: {},
		cases: [
			{
				status: {
					_eq: 'published',
				},
			},
		],
		children: [
			{
				type: 'field',
				fieldKey: 'test-field-a',
				name: 'test-field-a',
				whenCase: [0],
			},
		],
	});
});

test('Rejects a nested collection that is inactive', async () => {
	const schema = new SchemaBuilder()
		.collection('articles', (c) => {
			c.field('id').id();
			c.field('author').m2o('authors');
		})
		.collection('authors', (c) => {
			c.field('id').id();
		})
		.options({ status: 'inactive' })
		.build();

	const ast = {
		type: 'root',
		name: 'articles',
		query: {},
		children: [
			{
				type: 'm2o',
				name: 'authors',
				fieldKey: 'author',
				relation: { collection: 'articles', field: 'author', related_collection: 'authors' },
				query: {},
				children: [{ type: 'field', fieldKey: 'id', name: 'id' }],
			},
		],
	} as unknown as AST;

	const accountability = { user: null, roles: [], admin: true } as unknown as Accountability;

	await expect(validateAst({ ast, action: 'read', accountability }, { schema } as Context)).rejects.toMatchObject({
		code: 'COLLECTION_INACTIVE',
		extensions: { collection: 'authors' },
	});
});

test('Rejects an inactive collection reached through a filter rather than a field', async () => {
	const schema = new SchemaBuilder()
		.collection('articles', (c) => {
			c.field('id').id();
			c.field('author').m2o('authors');
		})
		.collection('authors', (c) => {
			c.field('id').id();
		})
		.options({ status: 'inactive' })
		.build();

	const ast = {
		type: 'root',
		name: 'articles',
		children: [{ type: 'field', fieldKey: 'id', name: 'id' }],
		query: { filter: { author: { id: { _eq: 1 } } } },
	} as unknown as AST;

	const accountability = { user: null, roles: [], admin: true } as unknown as Accountability;

	await expect(validateAst({ ast, action: 'read', accountability }, { schema } as Context)).rejects.toMatchObject({
		code: 'COLLECTION_INACTIVE',
	});
});

test('Leaves an AST alone when every collection it touches is active', async () => {
	const schema = new SchemaBuilder()
		.collection('articles', (c) => {
			c.field('id').id();
			c.field('author').m2o('authors');
		})
		.collection('authors', (c) => {
			c.field('id').id();
		})
		.collection('unrelated', (c) => {
			c.field('id').id();
		})
		.options({ status: 'inactive' })
		.build();

	const ast = {
		type: 'root',
		name: 'articles',
		query: {},
		children: [
			{
				type: 'm2o',
				name: 'authors',
				fieldKey: 'author',
				relation: { collection: 'articles', field: 'author', related_collection: 'authors' },
				query: {},
				children: [{ type: 'field', fieldKey: 'id', name: 'id' }],
			},
		],
	} as unknown as AST;

	const accountability = { user: null, roles: [], admin: true } as unknown as Accountability;

	await expect(validateAst({ ast, action: 'read', accountability }, { schema } as Context)).resolves.toBeDefined();
});

describe('aliases shadowing a filtered relation', () => {
	function createSchema({ vaultStatus }: { vaultStatus?: 'inactive' } = {}) {
		const builder = new SchemaBuilder()
			.collection('articles', (c) => {
				c.field('id').id();
				c.field('author').m2o('secrets');
				c.field('writer').m2o('writers');
				c.field('hidden').m2o('vault');
				c.field('comments').o2m('comments', 'article');
			})
			.collection('secrets', (c) => {
				c.field('id').id();
				c.field('email').string();
			})
			.collection('writers', (c) => {
				c.field('id').id();
				c.field('email').string();
			})
			.collection('comments', (c) => {
				c.field('id').id();
				c.field('email').string();
			})
			.collection('vault', (c) => {
				c.field('id').id();
				c.field('email').string();
			});

		return (vaultStatus ? builder.options({ status: vaultStatus }) : builder).build();
	}

	function grantRead(collections: string[]) {
		vi.mocked(fetchPolicies).mockResolvedValue(['test-policy-1']);

		vi.mocked(fetchPermissions).mockImplementation(async (options) =>
			collections
				.filter((collection) => options.collections?.includes(collection))
				.map((collection) => ({
					policy: 'test-policy-1',
					collection,
					action: 'read',
					fields: ['*'],
					permissions: {},
					validation: null,
					presets: null,
				})),
		);
	}

	function createM2oAliasAst(schema: SchemaOverview) {
		return {
			type: 'root',
			name: 'articles',
			query: { filter: { writer: { id: { _nnull: true } } } },
			children: [
				{ type: 'field', fieldKey: 'id', name: 'id' },
				{
					type: 'm2o',
					name: 'hidden',
					fieldKey: 'writer',
					relation: schema.relations.find((relation) => relation.field === 'hidden'),
					query: {},
					children: [{ type: 'field', fieldKey: 'email', name: 'email' }],
				},
			],
		} as unknown as AST;
	}

	const accountability = { user: null, roles: [] } as unknown as Accountability;

	test('rejects a filter on an unreadable collection through a relational count alias', async () => {
		const schema = createSchema();

		grantRead(['articles', 'comments', 'writers', 'vault']);

		const ast = {
			type: 'root',
			name: 'articles',
			query: { filter: { author: { email: { _starts_with: 'alice' } } } },
			children: [
				{ type: 'field', fieldKey: 'id', name: 'id' },
				{
					type: 'functionField',
					fieldKey: 'author',
					name: 'count(comments)',
					query: {},
					relatedCollection: 'comments',
				},
			],
		} as unknown as AST;

		await expect(validateAst({ ast, action: 'read', accountability }, { schema } as Context)).rejects.toThrowError(
			ForbiddenError,
		);
	});

	test('allows an m2o alias shadowing a filtered m2o when both collections are readable', async () => {
		const schema = createSchema();

		grantRead(['articles', 'comments', 'writers', 'vault']);

		await expect(
			validateAst({ ast: createM2oAliasAst(schema), action: 'read', accountability }, { schema } as Context),
		).resolves.toBeDefined();

		expect(vi.mocked(fetchPermissions).mock.calls[0]![0].collections).toEqual(
			expect.arrayContaining(['articles', 'writers', 'vault']),
		);
	});

	test('rejects an inactive collection reached through an m2o alias for admins', async () => {
		const schema = createSchema({ vaultStatus: 'inactive' });
		const admin = { user: null, roles: [], admin: true } as unknown as Accountability;

		await expect(
			validateAst({ ast: createM2oAliasAst(schema), action: 'read', accountability: admin }, { schema } as Context),
		).rejects.toThrowError(CollectionInactiveError);
	});
});
