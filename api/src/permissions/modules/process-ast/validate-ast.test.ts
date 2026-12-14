import { CollectionInactiveError, ForbiddenError } from '@directus/errors';
import { SchemaBuilder } from '@directus/schema-builder';
import type { Accountability, Permission, PermissionsAction, SchemaOverview } from '@directus/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { getAstFromQuery } from '../../../database/get-ast-from-query/get-ast-from-query.js';
import type { AST } from '../../../types/ast.js';
import { fetchPermissions } from '../../lib/fetch-permissions.js';
import { fetchPolicies } from '../../lib/fetch-policies.js';
import type { Context } from '../../types.js';
import { getFieldAccess } from './lib/field-access.js';
import type { AccessRequirement } from './types.js';
import { validateAst } from './validate-ast.js';

vi.mock('../../lib/fetch-policies.js');
vi.mock('../../lib/fetch-permissions.js');

vi.mock('./lib/field-access.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('./lib/field-access.js')>();
	return { ...actual, getFieldAccess: vi.fn(actual.getFieldAccess) };
});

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

	await expect(async () => validateAst({ action: 'read', accountability, ast }, { schema } as Context)).rejects.toThrow(
		ForbiddenError,
	);
});

test('Validates all paths existence in AST if current user is admin', async () => {
	const ast = { type: 'root', name: 'test-collection', query: {}, children: [] } as unknown as AST;
	const schema = new SchemaBuilder().build();
	const accountability = { admin: true } as unknown as Accountability;

	await expect(async () => validateAst({ action: 'read', accountability, ast }, { schema } as Context)).rejects.toThrow(
		ForbiddenError,
	);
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
	).rejects.toThrow(ForbiddenError);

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

		await expect(validateAst({ ast, action: 'read', accountability }, { schema } as Context)).rejects.toThrow(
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
		).rejects.toThrow(CollectionInactiveError);
	});
});

describe('requirements', () => {
	const SHADOW = 'directus_shadow_articles';

	const schema = {
		...new SchemaBuilder()
			.collection('articles', (c) => {
				c.field('id').id();
				c.field('title').string();
				c.field('status').string();
			})
			.collection('comments', (c) => {
				c.field('id').id();
			})
			.build(),
		versioning: { articles: { shadow: { collection: SHADOW } } },
	} as unknown as SchemaOverview;

	const accountability = { user: null, roles: [] } as unknown as Accountability;

	type Grant = { action: PermissionsAction; collection: string; fields: string[] };

	function requirement(overrides: Partial<AccessRequirement> = {}): AccessRequirement {
		return {
			path: '',
			collection: 'articles',
			checkedAs: 'action',
			fields: new Set(['title']),
			grantedBy: [overrides.collection ?? 'articles'],
			optional: false,
			...overrides,
		};
	}

	type ValidateOptions = {
		/** Action of the request */
		action: PermissionsAction;
		/** Used instead of the ones `getFieldAccess` collects from the AST */
		requirements: AccessRequirement[];
		/** Permissions of the role, none by default */
		permissions?: Grant[];
	};

	function validate({ action, requirements, permissions = [] }: ValidateOptions) {
		// Called before pruning, to know which permissions to fetch, and after
		vi.mocked(getFieldAccess).mockReturnValueOnce(requirements).mockReturnValueOnce(requirements);

		vi.mocked(fetchPolicies).mockResolvedValue(['test-policy-1']);

		vi.mocked(fetchPermissions).mockImplementation(async (options) =>
			permissions
				.filter(
					(permission) => permission.action === options.action && options.collections?.includes(permission.collection),
				)
				.map(
					({ action, collection, fields }): Permission => ({
						policy: 'test-policy-1',
						collection,
						action,
						fields,
						permissions: {},
						validation: null,
						presets: null,
					}),
				),
		);

		const ast = { type: 'root', name: 'articles', query: {}, children: [] } as unknown as AST;

		return validateAst({ ast, action, accountability }, { schema } as Context);
	}

	/** Requirement of every versioned level: read access to its shadow table, here without fields of the query */
	const ownShadow = requirement({ collection: SHADOW, checkedAs: 'read', fields: new Set() });

	describe('checkedAs', () => {
		// GET /items/articles?fields=title&filter[status][_eq]=published
		test('checks every requirement against the read permissions on read requests', async () => {
			const requirements = [
				requirement({ checkedAs: 'action', fields: new Set(['title']) }),
				requirement({ checkedAs: 'read', fields: new Set(['status']) }),
			];

			await expect(
				validate({
					action: 'read',
					requirements,
					permissions: [{ action: 'read', collection: 'articles', fields: ['title', 'status'] }],
				}),
			).resolves.toBeDefined();

			expect(fetchPermissions).toHaveBeenCalledOnce();
		});

		// PATCH /items/articles/1 { "title": "New" }, from a role that may update `title`
		test('passes an `action` requirement granted by the permissions of the action', async () => {
			await expect(
				validate({
					action: 'update',
					requirements: [requirement({ checkedAs: 'action' })],
					permissions: [{ action: 'update', collection: 'articles', fields: ['title'] }],
				}),
			).resolves.toBeDefined();
		});

		// PATCH /items/articles/1 { "title": "New" }, from a role that may only read `title`
		test('rejects an `action` requirement granted by the read permissions only', async () => {
			await expect(
				validate({
					action: 'update',
					requirements: [requirement({ checkedAs: 'action' })],
					permissions: [{ action: 'read', collection: 'articles', fields: ['title'] }],
				}),
			).rejects.toThrow('access collection "articles"');
		});
	});

	describe('fields', () => {
		// GET /items/articles?fields=title, from a role without read permission on `articles`
		test('throws when there are no permissions for the collection', async () => {
			await expect(validate({ action: 'read', requirements: [requirement()] })).rejects.toThrow(
				'You don\'t have permission to access collection "articles" or it does not exist. Queried in root.',
			);
		});

		// GET /items/articles?fields=title,status, from a role that may read `title` only
		test('throws for fields the permissions do not grant', async () => {
			await expect(
				validate({
					action: 'read',
					requirements: [requirement({ fields: new Set(['title', 'status']) })],
					permissions: [{ action: 'read', collection: 'articles', fields: ['title'] }],
				}),
			).rejects.toThrow('access field "status" in collection "articles"');
		});

		// GET /items/articles?fields=count(comments)
		test('requires only access to the collection for an empty set of fields', async () => {
			const requirements = [requirement({ path: 'comments', collection: 'comments', fields: new Set() })];

			await expect(
				validate({
					action: 'read',
					requirements,
					permissions: [{ action: 'read', collection: 'comments', fields: [] }],
				}),
			).resolves.toBeDefined();

			await expect(validate({ action: 'read', requirements })).rejects.toThrow(
				'access collection "comments" or it does not exist. Queried in "comments"',
			);
		});

		// GET /items/articles?version=true&fields=title,directus_version.name&filter[directus_version][type][_eq]=draft
		test('requires only access to the collection for version system fields', async () => {
			const requirements = [
				requirement({ fields: new Set(['title', 'directus_version.name']), grantedBy: ['articles', SHADOW] }),
				requirement({ checkedAs: 'read', fields: new Set(['directus_version.type']), optional: true }),
				ownShadow,
			];

			await expect(
				validate({
					action: 'read',
					requirements,
					permissions: [
						{ action: 'read', collection: 'articles', fields: ['title'] },
						{ action: 'read', collection: SHADOW, fields: ['title'] },
					],
				}),
			).resolves.toBeDefined();
		});
	});

	// GET /items/articles?version=true&fields=title,status
	describe('grantedBy', () => {
		const requirements = [
			requirement({ fields: new Set(['title', 'status']), grantedBy: ['articles', SHADOW] }),
			ownShadow,
		];

		test('fetches the permissions of every collection of grantedBy', async () => {
			await validate({
				action: 'read',
				requirements,
				permissions: [{ action: 'read', collection: SHADOW, fields: ['*'] }],
			});

			expect(vi.mocked(fetchPermissions).mock.calls[0]![0].collections).toEqual(['articles', SHADOW]);
		});

		// A role that may read `title` on live items and `status` on versions
		test('combines the permissions of every collection of grantedBy', async () => {
			await expect(
				validate({
					action: 'read',
					requirements,
					permissions: [
						{ action: 'read', collection: 'articles', fields: ['title'] },
						{ action: 'read', collection: SHADOW, fields: ['status'] },
					],
				}),
			).resolves.toBeDefined();
		});

		// A reviewer that may read all versions, but no live items
		test('is satisfied by any one collection of grantedBy', async () => {
			await expect(
				validate({
					action: 'read',
					requirements,
					permissions: [{ action: 'read', collection: SHADOW, fields: ['*'] }],
				}),
			).resolves.toBeDefined();
		});

		test('throws for fields none of grantedBy grant', async () => {
			await expect(
				validate({
					action: 'read',
					requirements,
					permissions: [
						{ action: 'read', collection: 'articles', fields: ['title'] },
						{ action: 'read', collection: SHADOW, fields: ['title'] },
					],
				}),
			).rejects.toThrow('access field "status" in collection "articles"');
		});

		// GET /items/articles?fields=title without `version=true`, from the reviewer
		test('ignores permissions of collections outside grantedBy', async () => {
			await expect(
				validate({
					action: 'read',
					requirements: [requirement()],
					permissions: [{ action: 'read', collection: SHADOW, fields: ['*'] }],
				}),
			).rejects.toThrow('access collection "articles"');
		});
	});

	// GET /items/articles?version=true&filter[status][_eq]=draft
	describe('optional', () => {
		const requirements = [
			requirement({ checkedAs: 'read', fields: new Set(['status']), optional: true }),
			requirement({ collection: SHADOW, checkedAs: 'read', fields: new Set(['status']) }),
		];

		// The reviewer: the cases exclude all live items, so the filter is never applied to them
		test('is skipped without permissions for any of grantedBy', async () => {
			await expect(
				validate({
					action: 'read',
					requirements,
					permissions: [{ action: 'read', collection: SHADOW, fields: ['*'] }],
				}),
			).resolves.toBeDefined();
		});

		// A role that may read `id` of live items
		test('is checked when one of grantedBy has permissions', async () => {
			await expect(
				validate({
					action: 'read',
					requirements,
					permissions: [
						{ action: 'read', collection: 'articles', fields: ['id'] },
						{ action: 'read', collection: SHADOW, fields: ['*'] },
					],
				}),
			).rejects.toThrow('access field "status" in collection "articles"');
		});

		// A role without access to live items or versions
		test('keeps checking the following requirements after skipping one', async () => {
			await expect(validate({ action: 'read', requirements })).rejects.toThrow(`access collection "${SHADOW}"`);
		});

		test('injects the cases and returns the AST after skipping one', async () => {
			const ast = await validate({
				action: 'read',
				requirements,
				permissions: [{ action: 'read', collection: SHADOW, fields: ['*'] }],
			});

			expect(ast).toMatchObject({ name: 'articles', cases: [] });
		});
	});

	// Defensive: ASTs of other actions come from `validateItemAccess`, without filter, sort or versions, so they only
	// have `action` requirements that aren't optional
	describe('requirements no request produces yet', () => {
		test('passes a `read` requirement on other actions granted by the read permissions', async () => {
			await expect(
				validate({
					action: 'update',
					requirements: [requirement({ checkedAs: 'read' })],
					permissions: [{ action: 'read', collection: 'articles', fields: ['title'] }],
				}),
			).resolves.toBeDefined();
		});

		test('rejects a `read` requirement on other actions granted by the permissions of the action only', async () => {
			await expect(
				validate({
					action: 'update',
					requirements: [requirement({ checkedAs: 'read' })],
					permissions: [{ action: 'update', collection: 'articles', fields: ['title'] }],
				}),
			).rejects.toThrow('access collection "articles"');
		});

		test('skips an optional `action` requirement on other actions without permissions of the action', async () => {
			await expect(
				validate({
					action: 'update',
					requirements: [
						requirement({ checkedAs: 'action', optional: true }),
						requirement({ collection: SHADOW, checkedAs: 'action' }),
					],
					permissions: [{ action: 'read', collection: 'articles', fields: ['*'] }],
				}),
			).rejects.toThrow(`access collection "${SHADOW}"`);
		});

		test('skips an optional `read` requirement on other actions without read permissions', async () => {
			await expect(
				validate({
					action: 'update',
					requirements: [
						requirement({ checkedAs: 'read', optional: true }),
						requirement({ collection: SHADOW, checkedAs: 'read' }),
					],
					permissions: [{ action: 'update', collection: 'articles', fields: ['*'] }],
				}),
			).rejects.toThrow(`access collection "${SHADOW}"`);
		});
	});
});

describe('pruning', () => {
	const schema = new SchemaBuilder()
		.collection('articles', (c) => {
			c.field('id').id();
			c.field('title').string();
			c.field('author').m2o('users');
		})
		.collection('users', (c) => {
			c.field('id').id();
		})
		.collection('blocks', (c) => {
			c.field('id').id();
			c.field('content').m2a(['text']);
		})
		.collection('text', (c) => {
			c.field('id').id();
		})
		.build();

	const accountability = { user: null, roles: [] } as unknown as Accountability;

	function grantRead(grants: Record<string, string[]>) {
		vi.mocked(fetchPolicies).mockResolvedValue(['test-policy-1']);

		vi.mocked(fetchPermissions).mockImplementation(async (options) =>
			Object.entries(grants)
				.filter(([collection]) => options.action === 'read' && options.collections?.includes(collection))
				.map(([collection, fields]) => ({
					policy: 'test-policy-1',
					collection,
					action: 'read',
					fields,
					permissions: {},
					validation: null,
					presets: null,
				})),
		);
	}

	function validate(collection: string, query: Record<string, unknown>, context: Context = { schema } as Context) {
		const ast = getAstFromQuery({ collection, query }, context);
		return validateAst({ ast, action: 'read', accountability }, context);
	}

	test('drops what a wildcard expands to that is not readable before validating', async () => {
		grantRead({ articles: ['id'] });

		const ast = await validate('articles', { fields: ['*.*'] });

		expect(ast.children.map((child) => child.fieldKey)).toEqual(['id']);
		expect(ast.query.sort).toEqual(['id']);
	});

	test('rejects a field that is not readable when requested by name', async () => {
		grantRead({ articles: ['id'] });

		await expect(validate('articles', { fields: ['*', 'title'] })).rejects.toThrow(
			'access field "title" in collection "articles"',
		);
	});

	test('rejects a requested sort on a field that is not readable', async () => {
		grantRead({ articles: ['id'] });

		await expect(validate('articles', { fields: ['id'], sort: ['title'] })).rejects.toThrow(ForbiddenError);
	});

	test('fetches the permissions of collections that are pruned', async () => {
		grantRead({ articles: ['*'] });

		const ast = await validate('articles', { fields: ['id', 'author.id'] });

		expect(ast.children.map((child) => child.fieldKey)).toEqual(['id']);

		expect(fetchPermissions).toHaveBeenCalledOnce();
		expect(vi.mocked(fetchPermissions).mock.calls[0]![0].collections).toEqual(['articles', 'users']);
	});

	test('prunes with the permissions of the action, not the read permissions', async () => {
		vi.mocked(fetchPolicies).mockResolvedValue(['test-policy-1']);

		vi.mocked(fetchPermissions).mockImplementation(async (options) =>
			options.action === 'update'
				? [
						{
							policy: 'test-policy-1',
							collection: 'articles',
							action: 'update',
							fields: ['*'],
							permissions: {},
							validation: null,
							presets: null,
						},
					]
				: [],
		);

		const ast: AST = {
			type: 'root',
			name: 'articles',
			query: {},
			children: [{ type: 'field', name: 'title', fieldKey: 'title', whenCase: [], alias: false }],
			cases: [],
			versioned: false,
			defaultSort: false,
		};

		await validateAst({ ast, action: 'update', accountability }, { schema } as Context);

		expect(ast.children.map((child) => child.fieldKey)).toEqual(['title']);
	});

	test('rejects an inactive collection named through the a2o scope syntax', async () => {
		const inactive = {
			...schema,
			collections: { ...schema.collections, text: { ...schema.collections['text']!, status: 'inactive' } },
		} as SchemaOverview;

		grantRead({ blocks_content: ['*'], text: ['*'] });

		await expect(
			validate('blocks_content', { fields: ['item:text.id'] }, { schema: inactive } as Context),
		).rejects.toMatchObject({ code: 'COLLECTION_INACTIVE', extensions: { collection: 'text' } });
	});
});
