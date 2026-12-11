import { CollectionInactiveError, ForbiddenError } from '@directus/errors';
import { SchemaBuilder } from '@directus/schema-builder';
import type { Accountability, Permission, PermissionsAction, SchemaOverview } from '@directus/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { AST } from '../../../types/ast.js';
import { fetchPermissions } from '../../lib/fetch-permissions.js';
import { fetchPolicies } from '../../lib/fetch-policies.js';
import type { Context } from '../../types.js';
import { getFieldAccess } from './lib/fields-by-path.js';
import type { AccessRequirement } from './types.js';
import { validateAst } from './validate-ast.js';

vi.mock('../../lib/fetch-policies.js');
vi.mock('../../lib/fetch-permissions.js');

vi.mock('./lib/fields-by-path.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('./lib/fields-by-path.js')>();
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

	const schema = new SchemaBuilder()
		.collection('articles', (c) => {
			c.field('id').id();
			c.field('title').string();
			c.field('status').string();
		})
		.build();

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

	/** Runs `validateAst` with the given requirements instead of the ones `getFieldAccess` collects from the AST */
	function validate(action: PermissionsAction, requirements: AccessRequirement[], grants: Grant[] = []) {
		vi.mocked(getFieldAccess).mockReturnValueOnce({
			paths: new Map([['', { collection: 'articles', fields: new Set(['title', 'status']) }]]),
			requirements,
		});

		vi.mocked(fetchPolicies).mockResolvedValue(['test-policy-1']);

		vi.mocked(fetchPermissions).mockImplementation(async (options) =>
			grants
				.filter((grant) => grant.action === options.action && options.collections?.includes(grant.collection))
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
				validate('read', requirements, [{ action: 'read', collection: 'articles', fields: ['title', 'status'] }]),
			).resolves.toBeDefined();

			expect(fetchPermissions).toHaveBeenCalledOnce();
		});

		// PATCH /items/articles/1 { "title": "New" }
		test.each([
			{ granted: 'update', result: 'resolves' },
			{ granted: 'read', result: 'rejects' },
		] as const)(
			'checks an `action` requirement against the permissions of the action, granted for $granted',
			async ({ granted, result }) => {
				const promise = validate(
					'update',
					[requirement({ checkedAs: 'action' })],
					[{ action: granted, collection: 'articles', fields: ['title'] }],
				);

				if (result === 'resolves') await expect(promise).resolves.toBeDefined();
				else await expect(promise).rejects.toThrow(ForbiddenError);
			},
		);
	});

	describe('fields', () => {
		// GET /items/articles?fields=title, from a role without read permission on `articles`
		test('throws when there are no permissions for the collection', async () => {
			await expect(validate('read', [requirement()])).rejects.toThrow(
				'You don\'t have permission to access collection "articles" or it does not exist. Queried in root.',
			);
		});

		// GET /items/articles?fields=title,status, from a role that may read `title` only
		test('throws for fields the permissions do not grant', async () => {
			await expect(
				validate(
					'read',
					[requirement({ fields: new Set(['title', 'status']) })],
					[{ action: 'read', collection: 'articles', fields: ['title'] }],
				),
			).rejects.toThrow('access field "status" in collection "articles"');
		});

		// GET /items/articles?fields=count(comments)
		test('requires only access to the collection for an empty set of fields', async () => {
			const requirements = [requirement({ path: 'comments', collection: 'comments', fields: new Set() })];

			await expect(
				validate('read', requirements, [{ action: 'read', collection: 'comments', fields: [] }]),
			).resolves.toBeDefined();

			await expect(validate('read', requirements)).rejects.toThrow(
				'access collection "comments" or it does not exist. Queried in "comments"',
			);
		});

		// GET /items/articles?version=true&fields=title,directus_version.name&filter[directus_version][_null]=true
		test('requires only access to the collection for version system fields', async () => {
			const requirements = [
				requirement({ fields: new Set(['title', 'directus_version.name']), grantedBy: ['articles', SHADOW] }),
				requirement({ checkedAs: 'read', fields: new Set(['directus_version']), optional: true }),
				ownShadow,
			];

			await expect(
				validate('read', requirements, [
					{ action: 'read', collection: 'articles', fields: ['title'] },
					{ action: 'read', collection: SHADOW, fields: ['title'] },
				]),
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
			await validate('read', requirements, [{ action: 'read', collection: SHADOW, fields: ['*'] }]);

			expect(vi.mocked(fetchPermissions).mock.calls[0]![0].collections).toEqual(['articles', SHADOW]);
		});

		// A role that may read `title` on live items and `status` on versions
		test('combines the permissions of every collection of grantedBy', async () => {
			await expect(
				validate('read', requirements, [
					{ action: 'read', collection: 'articles', fields: ['title'] },
					{ action: 'read', collection: SHADOW, fields: ['status'] },
				]),
			).resolves.toBeDefined();
		});

		// A reviewer that may read all versions, but no live items
		test('is satisfied by any one collection of grantedBy', async () => {
			await expect(
				validate('read', requirements, [{ action: 'read', collection: SHADOW, fields: ['*'] }]),
			).resolves.toBeDefined();
		});

		test('throws for fields none of grantedBy grant', async () => {
			await expect(
				validate('read', requirements, [
					{ action: 'read', collection: 'articles', fields: ['title'] },
					{ action: 'read', collection: SHADOW, fields: ['title'] },
				]),
			).rejects.toThrow('access field "status" in collection "articles"');
		});

		// GET /items/articles?fields=title without `version=true`, from the reviewer
		test('ignores permissions of collections outside grantedBy', async () => {
			await expect(
				validate('read', [requirement()], [{ action: 'read', collection: SHADOW, fields: ['*'] }]),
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
				validate('read', requirements, [{ action: 'read', collection: SHADOW, fields: ['*'] }]),
			).resolves.toBeDefined();
		});

		// A role that may read `id` of live items
		test('is checked when one of grantedBy has permissions', async () => {
			await expect(
				validate('read', requirements, [
					{ action: 'read', collection: 'articles', fields: ['id'] },
					{ action: 'read', collection: SHADOW, fields: ['*'] },
				]),
			).rejects.toThrow('access field "status" in collection "articles"');
		});

		// A role without access to live items or versions
		test('keeps checking the following requirements after skipping one', async () => {
			await expect(validate('read', requirements)).rejects.toThrow(`access collection "${SHADOW}"`);
		});

		test('injects the cases and returns the AST after skipping one', async () => {
			const ast = await validate('read', requirements, [{ action: 'read', collection: SHADOW, fields: ['*'] }]);

			expect(ast).toMatchObject({ name: 'articles', cases: [] });
		});
	});

	// Defensive: ASTs of other actions come from `validateItemAccess`, without filter, sort or versions, so they only
	// have `action` requirements that aren't optional
	describe('requirements no request produces yet', () => {
		test.each([
			{ granted: 'read', result: 'resolves' },
			{ granted: 'update', result: 'rejects' },
		] as const)(
			'checks a `read` requirement against the read permissions on other actions, granted for $granted',
			async ({ granted, result }) => {
				const promise = validate(
					'update',
					[requirement({ checkedAs: 'read' })],
					[{ action: granted, collection: 'articles', fields: ['title'] }],
				);

				if (result === 'resolves') await expect(promise).resolves.toBeDefined();
				else await expect(promise).rejects.toThrow(ForbiddenError);
			},
		);

		test.each(['action', 'read'] as const)(
			'skips an optional `%s` requirement on other actions and keeps checking the following ones',
			async (checkedAs) => {
				const other = checkedAs === 'action' ? 'read' : 'update';

				await expect(
					validate(
						'update',
						[requirement({ checkedAs, optional: true }), requirement({ collection: SHADOW, checkedAs })],
						// Permissions of the other action don't count
						[{ action: other, collection: 'articles', fields: ['*'] }],
					),
				).rejects.toThrow(`access collection "${SHADOW}"`);
			},
		);
	});
});
