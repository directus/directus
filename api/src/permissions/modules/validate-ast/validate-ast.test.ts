import { CollectionInactiveError, ForbiddenError } from '@directus/errors';
import { SchemaBuilder } from '@directus/schema-builder';
import type { Filter, PermissionsAction, Query, SchemaOverview } from '@directus/types';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { type Grant, toAccess } from '../../../__utils__/access.js';
import { buildAst } from '../../../database/build-ast/build-ast.js';
import type { AST } from '../../../types/ast.js';
import type { Access } from '../../types.js';
import { type AccessRequirement, getAccessRequirements } from './lib/access-requirements.js';
import { validateAst } from './validate-ast.js';

vi.mock('./lib/access-requirements.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('./lib/access-requirements.js')>();
	return { ...actual, getAccessRequirements: vi.fn(actual.getAccessRequirements) };
});

beforeEach(() => {
	vi.clearAllMocks();
});

test('Returns the AST without cases with full access', () => {
	const schema = new SchemaBuilder()
		.collection('test-collection', (c) => {
			c.field('id').id();
		})
		.build();

	const ast = { type: 'root', name: 'test-collection', query: {}, children: [] } as unknown as AST;

	const output = validateAst(ast, { action: 'read' }, { schema, access: null });

	expect(output).toBe(ast);
	expect(output).not.toHaveProperty('cases');
});

test('Validates the existence of all paths with full access', () => {
	const ast = { type: 'root', name: 'test-collection', query: {}, children: [] } as unknown as AST;
	const schema = new SchemaBuilder().build();

	expect(() => validateAst(ast, { action: 'read' }, { schema, access: null })).toThrow(ForbiddenError);
});

test('Throws if no rules grant access', () => {
	const schema = new SchemaBuilder()
		.collection('test-collection', (c) => {
			c.field('id').id();
		})
		.build();

	const ast = { type: 'root', name: 'test-collection', query: {}, children: [] } as unknown as AST;

	expect(() => validateAst(ast, { action: 'read' }, { schema, access: toAccess([]) })).toThrow(ForbiddenError);
});

test('Injects permission cases for the provided AST', () => {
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

	const access = toAccess([
		{ collection: 'test-collection', fields: ['*'], permissions: { status: { _eq: 'published' } } as Filter },
	]);

	validateAst(ast, { action: 'read' }, { schema, access });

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

test('Rejects a nested collection that is inactive', () => {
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

	expect(() => validateAst(ast, { action: 'read' }, { schema, access: null })).toThrow(
		expect.objectContaining({ code: 'COLLECTION_INACTIVE', extensions: { collection: 'authors' } }),
	);

	expect(() =>
		validateAst(ast, { action: 'read' }, { schema, access: toAccess([{ collection: 'authors', fields: ['*'] }]) }),
	).toThrow(expect.objectContaining({ code: 'COLLECTION_INACTIVE', extensions: { collection: 'authors' } }));
});

test('Rejects a nested inactive collection without access to it as forbidden', () => {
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

	expect(() =>
		validateAst(ast, { action: 'read' }, { schema, access: toAccess([{ collection: 'articles', fields: ['*'] }]) }),
	).toThrow('You don\'t have permission to access collection "authors" or it does not exist. Queried in "author".');
});

test('Rejects an inactive collection reached through a filter rather than a field', () => {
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

	expect(() => validateAst(ast, { action: 'read' }, { schema, access: null })).toThrow(
		expect.objectContaining({ code: 'COLLECTION_INACTIVE' }),
	);
});

test('Leaves an AST alone when every collection it touches is active', () => {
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

	expect(() => validateAst(ast, { action: 'read' }, { schema, access: null })).not.toThrow();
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
		return toAccess(collections.map((collection) => ({ collection, fields: ['*'] })));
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

	test('rejects a filter on an unreadable collection through a relational count alias', () => {
		const schema = createSchema();
		const access = grantRead(['articles', 'comments', 'writers', 'vault']);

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

		expect(() => validateAst(ast, { action: 'read' }, { schema, access })).toThrow(ForbiddenError);
	});

	test('allows an m2o alias shadowing a filtered m2o when both collections are readable', () => {
		const schema = createSchema();
		const access = grantRead(['articles', 'comments', 'writers', 'vault']);

		expect(() => validateAst(createM2oAliasAst(schema), { action: 'read' }, { schema, access })).not.toThrow();
	});

	test.each(['writers', 'vault'])(
		'rejects an m2o alias shadowing a filtered m2o without access to %s',
		(collection) => {
			const schema = createSchema();

			const access = grantRead(
				['articles', 'comments', 'writers', 'vault'].filter((granted) => granted !== collection),
			);

			expect(() => validateAst(createM2oAliasAst(schema), { action: 'read' }, { schema, access })).toThrow(
				`access collection "${collection}"`,
			);
		},
	);

	test('rejects an inactive collection reached through an m2o alias with full access', () => {
		const schema = createSchema({ vaultStatus: 'inactive' });

		expect(() => validateAst(createM2oAliasAst(schema), { action: 'read' }, { schema, access: null })).toThrow(
			CollectionInactiveError,
		);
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

	function requirement(overrides: Partial<AccessRequirement> = {}): AccessRequirement {
		return {
			path: '',
			collection: 'articles',
			action: 'read',
			fields: ['title'],
			versioned: false,
			...overrides,
		};
	}

	type ValidateOptions = {
		/** Action of the request */
		action?: PermissionsAction;
		/** Used instead of the ones `getAccessRequirements` collects from the AST */
		requirements: AccessRequirement[];
		/** Rules of the access, none by default */
		grants?: Grant[];
	};

	function validate({ action = 'read', requirements, grants = [] }: ValidateOptions) {
		vi.mocked(getAccessRequirements).mockReturnValueOnce(requirements);

		const ast = { type: 'root', name: 'articles', query: {}, children: [] } as unknown as AST;

		return validateAst<PermissionsAction>(ast, { action }, { schema, access: toAccess(grants, action) });
	}

	describe('existence before permissions', () => {
		// GET /items/articles?fields=title,nope, from a role without read permission on `articles`
		test('rejects a field that does not exist before checking the permissions', () => {
			expect(() =>
				validate({
					requirements: [requirement(), requirement({ path: 'missing', collection: 'missing', fields: [] })],
				}),
			).toThrow('access collection "missing"');
		});

		test('checks the existence of versioned requirements', () => {
			expect(() =>
				validate({
					requirements: [requirement({ fields: ['nope'], versioned: true })],
					grants: [{ collection: 'comments', fields: ['*'] }],
				}),
			).toThrow('access field "nope" in collection "articles"');
		});
	});

	describe('action', () => {
		// PATCH /items/articles/1 { "title": "New" }, from a role that may update `title`
		test('passes a requirement granted by the rules of its action', () => {
			expect(() =>
				validate({
					action: 'update',
					requirements: [requirement({ action: 'update' })],
					grants: [{ action: 'update', collection: 'articles', fields: ['title'] }],
				}),
			).not.toThrow();
		});

		// PATCH /items/articles/1 { "title": "New" }, from a role that may only read `title`
		test('rejects a requirement granted by the rules of another action only', () => {
			expect(() =>
				validate({
					action: 'update',
					requirements: [requirement({ action: 'update' })],
					grants: [{ collection: 'articles', fields: ['title'] }],
				}),
			).toThrow('access collection "articles"');
		});

		test('checks `read` requirements against the read rules on other actions', () => {
			expect(() =>
				validate({
					action: 'update',
					requirements: [requirement()],
					grants: [{ collection: 'articles', fields: ['title'] }],
				}),
			).not.toThrow();

			expect(() =>
				validate({
					action: 'update',
					requirements: [requirement()],
					grants: [{ action: 'update', collection: 'articles', fields: ['title'] }],
				}),
			).toThrow('access collection "articles"');
		});
	});

	describe('fields', () => {
		// GET /items/articles?fields=title, from a role without read permission on `articles`
		test('throws when there are no rules for the collection', () => {
			expect(() => validate({ requirements: [requirement()] })).toThrow(
				'You don\'t have permission to access collection "articles" or it does not exist. Queried in root.',
			);
		});

		// GET /items/articles?fields=title,status, from a role that may read `title` only
		test('throws for fields the rules do not grant', () => {
			expect(() =>
				validate({
					requirements: [requirement({ fields: ['title', 'status'] })],
					grants: [{ collection: 'articles', fields: ['title'] }],
				}),
			).toThrow('access field "status" in collection "articles"');
		});

		// GET /items/articles?fields=count(comments)
		test('requires only access to the collection for an empty set of fields', () => {
			const requirements = [requirement({ path: 'comments', collection: 'comments', fields: [] })];

			expect(() => validate({ requirements, grants: [{ collection: 'comments', fields: [] }] })).not.toThrow();

			expect(() => validate({ requirements })).toThrow(
				'access collection "comments" or it does not exist. Queried in "comments"',
			);
		});

		// GET /items/articles?version=true&fields=title,directus_version.name&filter[directus_version][type][_eq]=draft
		test('requires only access to the collection for version system fields', () => {
			const requirements = [
				requirement({ fields: ['title', 'directus_version.name'], versioned: true }),
				requirement({ fields: ['directus_version.type'], versioned: true }),
			];

			expect(() =>
				validate({
					requirements,
					grants: [
						{ collection: 'articles', fields: ['title'] },
						{ collection: SHADOW, fields: ['title'] },
					],
				}),
			).not.toThrow();
		});
	});

	// GET /items/articles?version=true&fields=title,status, or filtering and sorting on them
	describe('versioned', () => {
		const requirements = [requirement({ fields: ['title', 'status'], versioned: true })];

		// A role that may read `title` on live items and `status` on versions
		test('lets the collection or its shadow table grant the fields', () => {
			expect(() =>
				validate({
					requirements,
					grants: [
						{ collection: 'articles', fields: ['title'] },
						{ collection: SHADOW, fields: ['status'] },
					],
				}),
			).not.toThrow();
		});

		// A reviewer that may read all versions, but no live items, which the cases exclude
		test('is satisfied by the shadow table alone', () => {
			expect(() => validate({ requirements, grants: [{ collection: SHADOW, fields: ['*'] }] })).not.toThrow();
		});

		// A role that may read live items, but no versions, which the cases exclude
		test('is satisfied by the collection alone', () => {
			expect(() => validate({ requirements, grants: [{ collection: 'articles', fields: ['*'] }] })).not.toThrow();
		});

		test('throws for fields neither grants', () => {
			expect(() =>
				validate({
					requirements,
					grants: [
						{ collection: 'articles', fields: ['title'] },
						{ collection: SHADOW, fields: ['title'] },
					],
				}),
			).toThrow('access field "status" in collection "articles"');
		});

		test('throws without access to either', () => {
			expect(() => validate({ requirements })).toThrow('access collection "articles"');
		});

		// GET /items/articles?fields=title without `version=true`, from the reviewer
		test('ignores the shadow table for requirements that are not versioned', () => {
			expect(() =>
				validate({ requirements: [requirement()], grants: [{ collection: SHADOW, fields: ['*'] }] }),
			).toThrow('access collection "articles"');
		});

		test('checks collections without a shadow table like any other', () => {
			const requirements = [requirement({ collection: 'comments', fields: [], versioned: true })];

			expect(() => validate({ requirements, grants: [{ collection: 'comments', fields: [] }] })).not.toThrow();
			expect(() => validate({ requirements })).toThrow('access collection "comments"');
		});

		test('uses the rules of the shadow table for the action of the requirement', () => {
			const requirements = [requirement({ action: 'update', versioned: true })];

			expect(() =>
				validate({ action: 'update', requirements, grants: [{ collection: SHADOW, fields: ['*'] }] }),
			).toThrow('access collection "articles"');

			expect(() =>
				validate({
					action: 'update',
					requirements,
					grants: [{ action: 'update', collection: SHADOW, fields: ['*'] }],
				}),
			).not.toThrow();
		});

		// GET /items/articles?version=true&fields=directus_version.user_created, where live items get the ones of their
		// published version only where the shadow cases allow reading it
		test('requires no access to the shadow table for version system fields', () => {
			const requirements = [requirement({ fields: ['directus_version.user_created'], versioned: true })];

			expect(() => validate({ requirements, grants: [{ collection: 'articles', fields: ['id'] }] })).not.toThrow();
		});

		test('injects the cases and returns the AST', () => {
			const ast = validate({ requirements, grants: [{ collection: SHADOW, fields: ['*'] }] });

			expect(ast).toMatchObject({ name: 'articles', cases: [] });
		});
	});
});

describe('ASTs from buildAst', () => {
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

	function grantRead(grants: Record<string, string[]>) {
		return toAccess(Object.entries(grants).map(([collection, fields]) => ({ collection, fields })));
	}

	function validate(collection: string, query: Query, access: Access, context = { schema }) {
		const ast = buildAst({ collection, query }, { ...context, access });
		return validateAst(ast, { action: 'read' }, { ...context, access });
	}

	test('rejects a field that is not readable when requested by name', () => {
		expect(() => validate('articles', { fields: ['*', 'title'] }, grantRead({ articles: ['id'] }))).toThrow(
			'access field "title" in collection "articles"',
		);
	});

	test('rejects a requested sort on a field that is not readable', () => {
		expect(() => validate('articles', { fields: ['id'], sort: ['title'] }, grantRead({ articles: ['id'] }))).toThrow(
			ForbiddenError,
		);
	});

	test('rejects an inactive collection named through the a2o scope syntax', () => {
		const inactive = {
			...schema,
			collections: { ...schema.collections, text: { ...schema.collections['text']!, status: 'inactive' } },
		} as SchemaOverview;

		expect(() =>
			validate('blocks_content', { fields: ['item:text.id'] }, grantRead({ blocks_content: ['*'], text: ['*'] }), {
				schema: inactive,
			}),
		).toThrow(expect.objectContaining({ code: 'COLLECTION_INACTIVE', extensions: { collection: 'text' } }));
	});
});
