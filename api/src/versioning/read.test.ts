import type { CollectionBuilder } from '@directus/schema-builder';
import { SchemaBuilder } from '@directus/schema-builder';
import type { Accountability, Filter, Item, Permission, Query } from '@directus/types';
import knex from 'knex';
import { createTracker, MockClient } from 'knex-mock-client';
import { describe, expect, test, vi } from 'vitest';
import { getAstFromQuery } from '../database/get-ast-from-query/get-ast-from-query.js';
import { runAst } from '../database/run-ast/run-ast.js';
import { fetchPermissions } from '../permissions/lib/fetch-permissions.js';
import { getFieldAccess } from '../permissions/modules/process-ast/lib/field-access.js';
import { validateAst } from '../permissions/modules/process-ast/validate-ast.js';
import type { Context } from '../permissions/types.js';
import type { Access } from '../services/items.js';
import { VERSION_SYSTEM_FIELDS } from '../services/version-tables/constants.js';
import { formatSql } from '../test-utils/knex.js';
import { withVersioning } from '../test-utils/versioning.js';
import type { AST, ChildNode } from '../types/ast.js';

vi.mock('../permissions/lib/fetch-policies.js', () => ({ fetchPolicies: vi.fn().mockResolvedValue(['policy']) }));
vi.mock('../permissions/lib/fetch-permissions.js', () => ({ fetchPermissions: vi.fn().mockResolvedValue([]) }));

// The database helpers derive the dialect from the class name of the client
const CLIENTS = {
	postgres: class Client_PG extends MockClient {},
	mysql: class Client_MySQL2 extends MockClient {},
	mssql: class Client_MSSQL extends MockClient {},
	oracle: class Client_Oracledb extends MockClient {},
};

/**
 * Shadow tables a versioned read of the collection requires read access to, with the fields it reads from them
 */
function shadowFields(collection: string, query: Query, context: Context) {
	const ast = { type: 'root', name: collection, versioned: true, query, children: [], cases: [] } as unknown as AST;

	return Object.fromEntries(
		getFieldAccess(ast, context)
			.filter(({ collection }) => collection.startsWith('directus_shadow_'))
			.map(({ collection, fields }) => [collection, [...fields]]),
	);
}

function getVersionFields(children: ChildNode[]): string[] {
	return children.flatMap((child) => (child.type === 'version' ? [child.fieldKey] : []));
}

function versionSystemFields(c: CollectionBuilder) {
	c.field('version_id').id();
	c.field('version_name').string();
	c.field('version_type').string();
	c.field('version_date_created').timestamp();
	c.field('version_date_updated').timestamp();
	c.field('version_user_created').uuid();
	c.field('version_user_updated').uuid();
}

const builtSchema = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('author').m2o('authors');
		c.field('tags').o2m('tags', 'article');
		c.field('category').m2o('categories');
		c.field('comments').o2m('comments', 'article');
	})
	.options({ versioning: true })
	.collection('authors', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.options({ versioning: true })
	.collection('categories', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.collection('tags', (c) => {
		c.field('id').id();
		c.field('label').string();
	})
	.options({ versioning: true })
	.collection('directus_shadow_articles', (c) => {
		versionSystemFields(c);
		c.field('id').integer();
		c.field('title').string();
		c.field('author').integer();
		c.field('version_ref_author').m2o('directus_shadow_authors');
	})
	.collection('directus_shadow_authors', (c) => {
		versionSystemFields(c);
		c.field('id').integer();
		c.field('name').string();
	})
	.collection('directus_shadow_tags', (c) => {
		versionSystemFields(c);
		c.field('id').integer();
		c.field('label').string();
		c.field('version_ref_article').m2o('directus_shadow_articles');
	})
	.collection('directus_link_tags', (c) => {
		c.field('id').id();
		c.field('version_ref_article').integer();
	})
	// Not versioned, but linked to versions of articles
	.collection('comments', (c) => {
		c.field('id').id();
		c.field('body').text();
	})
	.collection('directus_link_comments', (c) => {
		c.field('id').id();
		c.field('version_ref_article').integer();
	})
	// String primary key, and a shadow table that's missing a live column
	.collection('pages', (c) => {
		c.field('slug').string().primary();
		c.field('body').text();
	})
	.options({ versioning: true })
	.collection('directus_shadow_pages', (c) => {
		versionSystemFields(c);
		c.field('slug').string();
	})
	// a2o relation to a versioned and a collection that isn't versioned
	.collection('posts', (c) => {
		c.field('id').id();
		c.field('collection').string();
		c.field('item').a2o(['authors', 'categories']);
	})
	.options({ versioning: true })
	.collection('directus_shadow_posts', (c) => {
		versionSystemFields(c);
		c.field('id').integer();
		c.field('collection').string();
		c.field('item').string();
		c.field('version_ref_item').integer();
	})
	.build();

/** The rows of the union collection, which are the same in every query of a collection */
const SOURCE = /\(select "(?:directus_shadow_)?\w+"\."[^]*?\) as "(directus_union_\w+)"/g;

type Options = {
	client?: keyof typeof CLIENTS;
	/** Rows returned for queries whose SQL contains the key, in order */
	responses?: [string, Record<string, unknown>[]][];
	/** Keep the rows of the union collection in the SQL instead of replacing them with its name */
	source?: boolean;
	/** Read permissions of a user that isn't an admin, the read is done as admin otherwise */
	permissions?: Partial<Permission>[];
};

function setup(options: Options = {}) {
	const db = knex.default({ client: CLIENTS[options.client ?? 'postgres'] });
	const tracker = createTracker(db);

	for (const [key, rows] of options.responses ?? []) {
		tracker.on.select((query) => query.sql.includes(key)).responseOnce(rows);
	}

	tracker.on.select(() => true).response([]);

	/** The executed queries, formatted and separated by a blank line, and the bindings of each */
	const queries = () => ({
		sql: tracker.history.select
			.map((query) => formatSql(options.source ? query.sql : query.sql.replace(SOURCE, '"$1"')))
			.join('\n\n'),
		bindings: tracker.history.select.map((query) => query.bindings),
	});

	return { db, queries };
}

function getAst(collection: string, query: Query) {
	const db = knex.default({ client: CLIENTS.postgres });

	return getAstFromQuery(
		{ collection, query, versioned: true },
		{ schema: withVersioning(db, builtSchema), access: null },
	);
}

/** Access of the read as `readByQuery` builds it from the read permissions, `null` for admins */
function toAccess(permissions: Options['permissions']): Access {
	if (!permissions) return null;

	const access = new Map<string, { read: { filter: Filter; fields: Set<string> }[] }>();

	for (const { collection, fields, permissions: filter } of permissions) {
		const rules = access.get(collection!) ?? { read: [] };
		rules.read.push({ filter: filter ?? {}, fields: new Set(fields ?? ['*']) });
		access.set(collection!, rules);
	}

	return access;
}

async function read(collection: string, query: Query, options: Options = {}) {
	const { db, queries } = setup(options);

	const context = { knex: db, schema: withVersioning(db, builtSchema), access: toAccess(options.permissions) };

	const accountability = options.permissions ? ({ user: 'user', role: null, admin: false } as Accountability) : null;

	vi.mocked(fetchPermissions).mockImplementation(async ({ collections }) =>
		(options.permissions ?? [])
			.filter((permission) => !collections || collections.includes(permission.collection!))
			.map((permission) => ({ action: 'read', permissions: {}, fields: ['*'], ...permission }) as Permission),
	);

	let ast = getAstFromQuery({ collection, query, versioned: true }, context);

	ast = await validateAst({ ast, action: 'read', accountability }, context);

	const items = (await runAst(ast, context.schema, accountability, { knex: db })) as Item[];

	return { items, ...queries() };
}

describe('version system fields', () => {
	const allFields = Object.keys(VERSION_SYSTEM_FIELDS)
		.map((key) => `directus_version.${key}`)
		.sort();

	test('splits version system fields off the other fields', async () => {
		const ast = getAst('articles', { fields: ['id', 'directus_version.type'] });

		expect(ast.children).toEqual([
			expect.objectContaining({ type: 'field', name: 'id' }),
			{ type: 'version', fieldKey: 'directus_version.type' },
		]);
	});

	test('returns the id for directus_version, without duplicates', async () => {
		const ast = getAst('articles', { fields: ['directus_version', 'directus_version.id'] });

		expect(getVersionFields(ast.children)).toEqual(['directus_version.id']);
	});

	test('returns the id for *', async () => {
		const ast = getAst('articles', { fields: ['*'] });

		expect(getVersionFields(ast.children)).toEqual(['directus_version.id']);
	});

	test('returns every key for directus_version.*', async () => {
		const ast = getAst('articles', { fields: ['id', 'directus_version.type', 'directus_version.*'] });

		expect(getVersionFields(ast.children).sort()).toEqual(allFields);
	});

	test('combines the id of the wildcard with other keys', async () => {
		const ast = getAst('articles', { fields: ['*', 'directus_version.type'] });

		expect(getVersionFields(ast.children).sort()).toEqual(['directus_version.id', 'directus_version.type']);
	});

	test('marks every level as versioned, without version nodes when no version system fields are requested', async () => {
		const ast = getAst('articles', { fields: ['id', 'author.name'] });
		const node = ast.children.find((child) => child.type === 'm2o')!;

		expect(ast.versioned).toBe(true);
		expect(node.versioned).toBe(true);
		expect(getVersionFields(ast.children)).toEqual([]);
		expect(node.type === 'm2o' && getVersionFields(node.children)).toEqual([]);
	});
});

describe('unknown version system fields', () => {
	const forbidden = (field: string, collection: string, path: string) =>
		expect.objectContaining({
			code: 'FORBIDDEN',
			message: `You don't have permission to access field "${field}" in collection "${collection}" or it does not exist. Queried in ${path}.`,
		});

	test.each<[string, Query, string, string, string]>([
		['fields', { fields: ['directus_version.nope'] }, 'directus_version.nope', 'articles', 'root'],
		['nested fields', { fields: ['author.directus_version.nope'] }, 'directus_version.nope', 'authors', '"author"'],
		['filter', { filter: { directus_version: { nope: { _eq: 1 } } } }, 'directus_version.nope', 'articles', 'root'],
		[
			'nested filter',
			{ filter: { author: { directus_version: { nope: { _eq: 1 } } } } },
			'directus_version.nope',
			'authors',
			'"author"',
		],
		['filter without a key', { filter: { directus_version: { _null: true } } }, 'directus_version', 'articles', 'root'],
		['sort', { sort: ['-directus_version.nope'] }, 'directus_version.nope', 'articles', 'root'],
		['group', { group: ['directus_version.nope'] }, 'directus_version.nope', 'articles', 'root'],
		['aggregate', { aggregate: { count: ['directus_version.nope'] } }, 'directus_version.nope', 'articles', 'root'],
	])('rejects them in %s like fields that do not exist', async (_, query, field, collection, path) => {
		await expect(read('articles', { fields: ['id'], ...query })).rejects.toEqual(forbidden(field, collection, path));
	});

	test('rejects them in a2o related collections', async () => {
		await expect(read('posts', { fields: ['item:authors.directus_version.nope'] })).rejects.toEqual(
			forbidden('directus_version.nope', 'authors', '"item:authors"'),
		);
	});
});

describe('source of the union collection', () => {
	test('combines live items with their published system fields and all unpublished versions', async () => {
		const { sql, bindings } = await read('articles', { fields: ['id', 'title'] }, { source: true });

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."title",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  (
			    select
			      "articles"."id" as "id",
			      "articles"."title" as "title",
			      "published"."version_id" as "version_id",
			      "published"."version_name" as "version_name",
			      'published' as "version_type",
			      "published"."version_date_created" as "version_date_created",
			      "published"."version_date_updated" as "version_date_updated",
			      "published"."version_user_created" as "version_user_created",
			      "published"."version_user_updated" as "version_user_updated",
			      NULL as "version_ref_author"
			    from
			      "articles"
			      left join "directus_shadow_articles" as "published" on "published"."id" = "articles"."id"
			      and "published"."version_type" = ?
			    union all
			    select
			      "directus_shadow_articles"."id" as "id",
			      "directus_shadow_articles"."title" as "title",
			      "directus_shadow_articles"."version_id" as "version_id",
			      "directus_shadow_articles"."version_name" as "version_name",
			      "directus_shadow_articles"."version_type" as "version_type",
			      "directus_shadow_articles"."version_date_created" as "version_date_created",
			      "directus_shadow_articles"."version_date_updated" as "version_date_updated",
			      "directus_shadow_articles"."version_user_created" as "version_user_created",
			      "directus_shadow_articles"."version_user_updated" as "version_user_updated",
			      "directus_shadow_articles"."version_ref_author" as "version_ref_author"
			    from
			      "directus_shadow_articles"
			    where
			      not "directus_shadow_articles"."version_type" = ?
			  ) as "directus_union_articles"
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    100,
			  ],
			]
		`);
	});

	test('selects version references from the link table for live items', async () => {
		const { sql, bindings } = await read('tags', { fields: ['id', 'label'] }, { source: true });

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_tags"."id",
			  "directus_union_tags"."label",
			  "directus_union_tags"."version_id",
			  "directus_union_tags"."version_name",
			  "directus_union_tags"."version_type",
			  "directus_union_tags"."version_date_created",
			  "directus_union_tags"."version_date_updated",
			  "directus_union_tags"."version_user_created",
			  "directus_union_tags"."version_user_updated",
			  "directus_union_tags"."version_ref_article"
			from
			  (
			    select
			      "tags"."id" as "id",
			      "tags"."label" as "label",
			      "published"."version_id" as "version_id",
			      "published"."version_name" as "version_name",
			      'published' as "version_type",
			      "published"."version_date_created" as "version_date_created",
			      "published"."version_date_updated" as "version_date_updated",
			      "published"."version_user_created" as "version_user_created",
			      "published"."version_user_updated" as "version_user_updated",
			      "directus_link_tags"."version_ref_article" as "version_ref_article"
			    from
			      "tags"
			      left join "directus_shadow_tags" as "published" on "published"."id" = "tags"."id"
			      and "published"."version_type" = ?
			      left join "directus_link_tags" on "directus_link_tags"."id" = "tags"."id"
			    union all
			    select
			      "directus_shadow_tags"."id" as "id",
			      "directus_shadow_tags"."label" as "label",
			      "directus_shadow_tags"."version_id" as "version_id",
			      "directus_shadow_tags"."version_name" as "version_name",
			      "directus_shadow_tags"."version_type" as "version_type",
			      "directus_shadow_tags"."version_date_created" as "version_date_created",
			      "directus_shadow_tags"."version_date_updated" as "version_date_updated",
			      "directus_shadow_tags"."version_user_created" as "version_user_created",
			      "directus_shadow_tags"."version_user_updated" as "version_user_updated",
			      "directus_shadow_tags"."version_ref_article" as "version_ref_article"
			    from
			      "directus_shadow_tags"
			    where
			      not "directus_shadow_tags"."version_type" = ?
			  ) as "directus_union_tags"
			order by
			  "directus_union_tags"."id" asc,
			  "directus_union_tags"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    100,
			  ],
			]
		`);
	});

	test('keeps string keys and selects null for columns missing in the shadow table', async () => {
		const { sql, bindings } = await read('pages', { fields: ['slug', 'body'] }, { source: true });

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_pages"."slug",
			  "directus_union_pages"."body",
			  "directus_union_pages"."version_id",
			  "directus_union_pages"."version_name",
			  "directus_union_pages"."version_type",
			  "directus_union_pages"."version_date_created",
			  "directus_union_pages"."version_date_updated",
			  "directus_union_pages"."version_user_created",
			  "directus_union_pages"."version_user_updated"
			from
			  (
			    select
			      "pages"."slug" as "slug",
			      "pages"."body" as "body",
			      "published"."version_id" as "version_id",
			      "published"."version_name" as "version_name",
			      'published' as "version_type",
			      "published"."version_date_created" as "version_date_created",
			      "published"."version_date_updated" as "version_date_updated",
			      "published"."version_user_created" as "version_user_created",
			      "published"."version_user_updated" as "version_user_updated"
			    from
			      "pages"
			      left join "directus_shadow_pages" as "published" on "published"."slug" = "pages"."slug"
			      and "published"."version_type" = ?
			    union all
			    select
			      "directus_shadow_pages"."slug" as "slug",
			      NULL as "body",
			      "directus_shadow_pages"."version_id" as "version_id",
			      "directus_shadow_pages"."version_name" as "version_name",
			      "directus_shadow_pages"."version_type" as "version_type",
			      "directus_shadow_pages"."version_date_created" as "version_date_created",
			      "directus_shadow_pages"."version_date_updated" as "version_date_updated",
			      "directus_shadow_pages"."version_user_created" as "version_user_created",
			      "directus_shadow_pages"."version_user_updated" as "version_user_updated"
			    from
			      "directus_shadow_pages"
			    where
			      not "directus_shadow_pages"."version_type" = ?
			  ) as "directus_union_pages"
			order by
			  "directus_union_pages"."slug" asc,
			  "directus_union_pages"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    100,
			  ],
			]
		`);
	});

	test.each(['mysql', 'mssql', 'oracle'] as const)('keeps keys uncast on %s', async (client) => {
		const { sql } = await read('pages', { fields: ['slug'] }, { source: true, client });

		expect(sql).not.toContain('CAST');
	});
});

describe('fields', () => {
	test('selects the primary key and version system fields when not requested', async () => {
		const { sql, bindings } = await read('articles', { fields: ['title'] });

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."title",
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    100,
			  ],
			]
		`);
	});

	test('ignores version system fields in the selection of live columns', async () => {
		const { sql, bindings } = await read('articles', { fields: ['title', 'directus_version.name'] });

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."title",
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    100,
			  ],
			]
		`);
	});

	test('returns version system fields through aliased relations', async () => {
		const ast = getAst('articles', { fields: ['writer.directus_version.type'], alias: { writer: 'author' } });
		const node = ast.children.find((child) => child.type === 'm2o')!;

		expect(node.fieldKey).toBe('writer');
		expect(node.children).toEqual([{ type: 'version', fieldKey: 'directus_version.type' }]);
	});

	test('returns version system fields of every related collection of unscoped a2o fields', async () => {
		const ast = getAst('posts', { fields: ['item.directus_version.type'] });
		const node = ast.children.find((child) => child.type === 'a2o')!;

		expect(node.type === 'a2o' && node.children).toEqual({
			authors: [{ type: 'version', fieldKey: 'directus_version.type' }],
			categories: [{ type: 'version', fieldKey: 'directus_version.type' }],
		});
	});

	test('returns the version id for directus_version and *', async () => {
		const responses: [string, Item[]][] = [
			[
				'directus_union_articles',
				[
					{ id: 1, title: 'Live', version_id: null, version_type: 'published' },
					{ id: null, title: 'Draft', version_id: 3, version_type: 'draft' },
				],
			],
		];

		const { items } = await read('articles', { fields: ['title', 'directus_version'] }, { responses });

		expect(items).toEqual([
			{ title: 'Live', directus_version: null },
			{ title: 'Draft', directus_version: 3 },
		]);

		const { items: wildcard } = await read('articles', { fields: ['*'] }, { responses });

		expect(wildcard).toEqual([
			expect.objectContaining({ title: 'Live', directus_version: null }),
			expect.objectContaining({ title: 'Draft', directus_version: 3 }),
		]);
	});

	test('returns all version system fields for *.* and the version id of related items', async () => {
		const ast = getAst('articles', { fields: ['*.*'] });
		const node = ast.children.find((child) => child.type === 'm2o')!;

		expect(getVersionFields(ast.children).sort()).toEqual(
			Object.keys(VERSION_SYSTEM_FIELDS)
				.map((key) => `directus_version.${key}`)
				.sort(),
		);

		expect(node.type === 'm2o' && getVersionFields(node.children)).toEqual(['directus_version.id']);
	});

	test('ignores version system fields of paths that are no relation', async () => {
		const ast = getAst('articles', { fields: ['id', 'title.directus_version.type'] });

		expect(ast.children).toEqual([expect.objectContaining({ type: 'field', name: 'id' })]);
	});
});

describe('filter', () => {
	test('maps version system fields to the system columns', async () => {
		const { sql, bindings } = await read('articles', {
			fields: ['id'],
			filter: { directus_version: { type: { _eq: 'draft' }, name: { _contains: 'review' } } },
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			where
			  "directus_union_articles"."version_type" = ?
			  and "directus_union_articles"."version_name" like ?
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    "draft",
			    "%review%",
			    100,
			  ],
			]
		`);
	});

	test('maps version system fields nested in logical operators', async () => {
		const { sql, bindings } = await read('articles', {
			fields: ['id'],
			filter: {
				_or: [{ title: { _eq: 'Hello' } }, { _and: [{ directus_version: { type: { _neq: 'published' } } }] }],
			},
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			where
			  (
			    "directus_union_articles"."title" = ?
			    or (not "directus_union_articles"."version_type" = ?)
			  )
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    "Hello",
			    "published",
			    100,
			  ],
			]
		`);
	});

	test('matches m2o filters against the live item or the referenced version', async () => {
		const { sql, bindings } = await read('articles', {
			fields: ['id'],
			filter: { author: { name: { _eq: 'Jane' } } },
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			  left join "authors" as "dilfv" on "directus_union_articles"."author" = "dilfv"."id"
			  left join "directus_shadow_authors" as "gefju" on "directus_union_articles"."version_ref_author" = "gefju"."version_id"
			where
			  (
			    (
			      "dilfv"."name" = ?
			      or (
			        "directus_union_articles"."author" is null
			        and "gefju"."name" = ?
			      )
			    )
			  )
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    "Jane",
			    "Jane",
			    100,
			  ],
			]
		`);
	});

	test('applies version system fields on related items to referenced versions and published live items', async () => {
		const { sql, bindings } = await read('articles', {
			fields: ['id'],
			filter: { author: { directus_version: { type: { _eq: 'published' } } } },
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			  left join "directus_shadow_authors" as "ghixa" on "directus_union_articles"."version_ref_author" = "ghixa"."version_id"
			where
			  (
			    (
			      "directus_union_articles"."author" is not null
			      or (
			        "directus_union_articles"."author" is null
			        and "ghixa"."version_type" = ?
			      )
			    )
			  )
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    "published",
			    100,
			  ],
			]
		`);
	});

	test('never matches live related items with version system fields that only versions have', async () => {
		const { sql, bindings } = await read('articles', {
			fields: ['id'],
			filter: { author: { directus_version: { type: { _eq: 'draft' } } } },
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			  left join "authors" as "bhqef" on "directus_union_articles"."author" = "bhqef"."id"
			  left join "directus_shadow_authors" as "ghixa" on "directus_union_articles"."version_ref_author" = "ghixa"."version_id"
			where
			  (
			    (
			      (1 = ?)
			      or (
			        "directus_union_articles"."author" is null
			        and "ghixa"."version_type" = ?
			      )
			    )
			  )
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    0,
			    "draft",
			    100,
			  ],
			]
		`);
	});

	test("never matches version system fields of related items in collections that aren't versioned", async () => {
		const { sql, bindings } = await read('articles', {
			fields: ['id'],
			filter: { category: { directus_version: { type: { _eq: 'draft' } } } },
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			  left join "categories" as "mnanc" on "directus_union_articles"."category" = "mnanc"."id"
			where
			  ((1 = ?))
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    0,
			    100,
			  ],
			]
		`);
	});

	test("matches published version system fields of related items in collections that aren't versioned", async () => {
		const { sql, bindings } = await read('articles', {
			fields: ['id'],
			filter: { category: { directus_version: { type: { _eq: 'published' } } } },
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			where
			  "directus_union_articles"."category" is not null
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    100,
			  ],
			]
		`);
	});

	test('applies every condition on the related item', async () => {
		const { sql, bindings } = await read('articles', {
			fields: ['id'],
			filter: { category: { name: { _eq: 'News' }, id: { _gt: 1 } } },
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			  left join "categories" as "qdoya" on "directus_union_articles"."category" = "qdoya"."id"
			where
			  (
			    (
			      "qdoya"."name" = ?
			      and "qdoya"."id" > ?
			    )
			  )
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    "News",
			    1,
			    100,
			  ],
			]
		`);
	});

	test('combines field and version system fields conditions on related items', async () => {
		const { sql, bindings } = await read('articles', {
			fields: ['id'],
			filter: { author: { name: { _eq: 'Jane' }, directus_version: { type: { _eq: 'draft' } } } },
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			  left join "authors" as "dilfv" on "directus_union_articles"."author" = "dilfv"."id"
			  left join "directus_shadow_authors" as "gefju" on "directus_union_articles"."version_ref_author" = "gefju"."version_id"
			where
			  (
			    (
			      (
			        "dilfv"."name" = ?
			        and 1 = ?
			      )
			      or (
			        "directus_union_articles"."author" is null
			        and (
			          "gefju"."name" = ?
			          and "gefju"."version_type" = ?
			        )
			      )
			    )
			  )
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    "Jane",
			    0,
			    "Jane",
			    "draft",
			    100,
			  ],
			]
		`);
	});

	test('keeps operators directly on m2o fields', async () => {
		const { sql, bindings } = await read('articles', { fields: ['id'], filter: { author: { _null: true } } });

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			where
			  "directus_union_articles"."author" is null
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    100,
			  ],
			]
		`);
	});

	test('filters o2m relations on the live related items', async () => {
		const { sql, bindings } = await read('articles', {
			fields: ['id'],
			filter: { tags: { _some: { label: { _eq: 'news' } } } },
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			  inner join (
			    select distinct
			      "directus_union_articles"."version_id",
			      "directus_union_articles"."id",
			      "directus_union_articles"."id" as "aholf",
			      "directus_union_articles"."version_id" as "akisj"
			    from
			      "directus_union_articles"
			      left join "tags" as "jaiqf" on "directus_union_articles"."id" = "jaiqf"."article"
			      and "directus_union_articles"."version_type" = ?
			    where
			      (
			        "directus_union_articles"."id" in (
			          select
			            "tags"."article" as "article"
			          from
			            "tags"
			          where
			            "tags"."article" is not null
			            and "tags"."label" = ?
			        )
			        and "directus_union_articles"."version_type" = ?
			      )
			    order by
			      "directus_union_articles"."id" asc,
			      "directus_union_articles"."version_id" asc
			    limit
			      ?
			  ) as "inner" on "directus_union_articles"."version_id" = "inner"."version_id"
			  or (
			    "directus_union_articles"."id" = "inner"."id"
			    and "directus_union_articles"."version_id" is null
			    and "inner"."version_id" is null
			  )
			order by
			  "inner"."aholf" asc,
			  "inner"."akisj" asc"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    "published",
			    "published",
			    "published",
			    "news",
			    "published",
			    100,
			  ],
			]
		`);
	});

	test('matches versions, which share the key of their live item but have no related items, with o2m _none filters', async () => {
		const { sql } = await read('articles', {
			fields: ['id'],
			filter: { tags: { _none: { label: { _eq: 'news' } } } },
		});

		const compact = sql.replace(/\s+/g, ' ');

		expect(compact).toContain('where not ( "directus_union_articles"."id" in (');
		expect(compact).toContain(') and "directus_union_articles"."version_type" = ? )');
	});

	test('only matches the live item with o2m _some filters', async () => {
		const { sql } = await read('articles', {
			fields: ['id'],
			filter: { tags: { _some: { label: { _eq: 'news' } } } },
		});

		const compact = sql.replace(/\s+/g, ' ');

		expect(compact).toContain('( "directus_union_articles"."id" in (');
		expect(compact).toContain(') and "directus_union_articles"."version_type" = ? )');
	});

	test('only joins o2m related items to the live item', async () => {
		const { sql } = await read('articles', { fields: ['id'], sort: ['tags.label'] });

		expect(sql.replace(/\s+/g, ' ')).toContain('on "directus_union_articles"."id" = "');

		expect(sql.replace(/\s+/g, ' ')).toMatch(/\."article" and "directus_union_articles"\."version_type" = \?/);
	});

	test('partitions o2m sorts by the version id and key', async () => {
		const { sql } = await read('articles', { fields: ['id'], sort: ['tags.label'] });

		expect(sql.replace(/\s+/g, ' ')).toContain(
			'partition by "directus_union_articles"."version_id", "directus_union_articles"."id" order by',
		);
	});

	test('only counts o2m related items of the live item', async () => {
		const { sql } = await read('articles', { fields: ['id', 'count(tags)'] });

		expect(sql.replace(/\s+/g, ' ')).toMatch(
			/where "\w+"\."article" = "directus_union_articles"\."id" and "directus_union_articles"\."version_type" = 'published' \)/,
		);
	});

	test('throws on unsupported operators on version system fields of live related items', async () => {
		await expect(
			read('articles', {
				fields: ['id'],
				filter: { author: { directus_version: { type: { _between: ['a', 'b'] } } } },
			}),
		).rejects.toThrow('Operator "_between" isn\'t supported');
	});

	test('matches version system fields of live related items in versioned collections against their published version', async () => {
		const { sql, bindings } = await read('articles', {
			fields: ['id'],
			filter: { author: { directus_version: { date_updated: { _gt: '2026-01-01' }, id: { _nnull: true } } } },
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			  left join "authors" as "lqjme" on "directus_union_articles"."author" = "lqjme"."id"
			  left join "directus_shadow_authors" as "umksj" on "lqjme"."id" = "umksj"."id"
			  and "umksj"."version_type" = ?
			  left join "directus_shadow_authors" as "equhv" on "directus_union_articles"."version_ref_author" = "equhv"."version_id"
			where
			  (
			    (
			      (
			        "umksj"."version_date_updated" > ?
			        and "umksj"."version_id" is not null
			      )
			      or (
			        "directus_union_articles"."author" is null
			        and (
			          "equhv"."version_date_updated" > ?
			          and "equhv"."version_id" is not null
			        )
			      )
			    )
			  )
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    "published",
			    "2026-01-01",
			    "2026-01-01",
			    100,
			  ],
			]
		`);
	});

	test('matches live related items without a published version like the root', async () => {
		const { sql } = await read('articles', {
			fields: ['id'],
			filter: { author: { directus_version: { id: { _null: true } } } },
		});

		expect(sql).toContain('"directus_shadow_authors" as');
		expect(sql).toMatch(/"version_id" is null/);
	});

	test('supports every operator on version system fields of live related items in versioned collections', async () => {
		const { sql } = await read('articles', {
			fields: ['id'],
			filter: { author: { directus_version: { date_updated: { _between: ['2026-01-01', '2026-02-01'] } } } },
		});

		expect(sql).toMatch(/"version_date_updated" between \? and \?/);
	});

	test('never matches live related items in versioned collections on types other than published', async () => {
		const { sql } = await read('articles', {
			fields: ['id'],
			filter: { author: { directus_version: { type: { _eq: 'draft' }, date_updated: { _nnull: true } } } },
		});

		expect(sql).toContain('(1 = ?)');
	});

	test('matches version system fields of live o2m related items in versioned collections', async () => {
		const { sql } = await read('articles', {
			fields: ['id'],
			filter: { tags: { directus_version: { name: { _eq: 'Spring' } } } },
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			  inner join (
			    select distinct
			      "directus_union_articles"."version_id",
			      "directus_union_articles"."id",
			      "directus_union_articles"."id" as "aholf",
			      "directus_union_articles"."version_id" as "akisj"
			    from
			      "directus_union_articles"
			      left join "tags" as "eyhmf" on "directus_union_articles"."id" = "eyhmf"."article"
			      and "directus_union_articles"."version_type" = ?
			      left join "directus_shadow_tags" as "amnan" on "eyhmf"."id" = "amnan"."id"
			      and "amnan"."version_type" = ?
			    where
			      (("amnan"."version_name" = ?))
			    order by
			      "directus_union_articles"."id" asc,
			      "directus_union_articles"."version_id" asc
			    limit
			      ?
			  ) as "inner" on "directus_union_articles"."version_id" = "inner"."version_id"
			  or (
			    "directus_union_articles"."id" = "inner"."id"
			    and "directus_union_articles"."version_id" is null
			    and "inner"."version_id" is null
			  )
			order by
			  "inner"."aholf" asc,
			  "inner"."akisj" asc"
		`);
	});

	test('matches version system fields of live o2m related items in versioned collections with _some', async () => {
		const { sql } = await read('articles', {
			fields: ['id'],
			filter: { tags: { _some: { label: { _eq: 'news' }, directus_version: { name: { _eq: 'Spring' } } } } },
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			  inner join (
			    select distinct
			      "directus_union_articles"."version_id",
			      "directus_union_articles"."id",
			      "directus_union_articles"."id" as "aholf",
			      "directus_union_articles"."version_id" as "akisj"
			    from
			      "directus_union_articles"
			      left join "tags" as "vmgni" on "directus_union_articles"."id" = "vmgni"."article"
			      and "directus_union_articles"."version_type" = ?
			    where
			      (
			        "directus_union_articles"."id" in (
			          select
			            "tags"."article" as "article"
			          from
			            "tags"
			            left join "directus_shadow_tags" as "xcgor" on "tags"."id" = "xcgor"."id"
			            and "xcgor"."version_type" = ?
			          where
			            "tags"."article" is not null
			            and (
			              "tags"."label" = ?
			              and "xcgor"."version_name" = ?
			            )
			        )
			        and "directus_union_articles"."version_type" = ?
			      )
			    order by
			      "directus_union_articles"."id" asc,
			      "directus_union_articles"."version_id" asc
			    limit
			      ?
			  ) as "inner" on "directus_union_articles"."version_id" = "inner"."version_id"
			  or (
			    "directus_union_articles"."id" = "inner"."id"
			    and "directus_union_articles"."version_id" is null
			    and "inner"."version_id" is null
			  )
			order by
			  "inner"."aholf" asc,
			  "inner"."akisj" asc"
		`);
	});

	test('requires read access to the shadow tables of live related items filtered on version system fields', async () => {
		const db = knex.default({ client: CLIENTS.postgres });
		const context = { knex: db, schema: withVersioning(db, builtSchema) };

		const shadows = shadowFields(
			'articles',
			{ filter: { author: { directus_version: { date_updated: { _nnull: true } } } } },
			context,
		);

		expect(shadows).toEqual({ directus_shadow_articles: ['author'], directus_shadow_authors: [] });
	});
});

describe('sort', () => {
	test('maps version system fields to the system columns', async () => {
		const { sql, bindings } = await read('articles', {
			fields: ['id'],
			sort: ['-directus_version.date_created', 'title'],
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			order by
			  "directus_union_articles"."version_date_created" desc,
			  "directus_union_articles"."title" asc,
			  "directus_union_articles"."version_id" asc,
			  "directus_union_articles"."id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    100,
			  ],
			]
		`);
	});

	test('sorts by the version id and key to keep the order of versions of an item stable', async () => {
		const { sql } = await read('articles', { fields: ['id'] });

		expect(sql).toContain(
			'order by\n  "directus_union_articles"."id" asc,\n  "directus_union_articles"."version_id" asc\n',
		);
	});

	test("doesn't repeat sorts on the version id or key", async () => {
		const { sql } = await read('articles', { fields: ['id'], sort: ['-directus_version.id'] });

		expect(sql).toContain(
			'order by\n  "directus_union_articles"."version_id" desc,\n  "directus_union_articles"."id" asc\n',
		);
	});
});

describe('aggregate', () => {
	test('groups by version system fields', async () => {
		const { sql, bindings } = await read('articles', {
			aggregate: { count: ['*'], countDistinct: ['directus_version.user_created'] },
			group: ['directus_version.type'],
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  count(*) as "count",
			  count(
			    distinct "directus_union_articles"."version_user_created"
			  ) as "countDistinct->version_user_created",
			  "directus_union_articles"."version_type"
			from
			  "directus_union_articles"
			group by
			  "directus_union_articles"."version_type"
			order by
			  "directus_union_articles"."version_type" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    100,
			  ],
			]
		`);
	});

	test('ignores the sort without a group', async () => {
		const { sql } = await read('articles', {
			aggregate: { count: ['*'] },
			sort: ['title', '-directus_version.date_created'],
		});

		expect(sql).not.toContain('order by');
	});

	test('counts rows by their version id, or the key without one, with o2m filters', async () => {
		const { sql } = await read('articles', {
			aggregate: { count: ['*'] },
			filter: { tags: { _some: { label: { _eq: 'news' } } } },
		});

		const compact = sql.replace(/\s+/g, ' ');

		expect(compact).toContain(
			'count( distinct case when "directus_union_articles"."version_id" is not null then "directus_union_articles"."version_id" end ) + count( distinct case when "directus_union_articles"."version_id" is null then "directus_union_articles"."id" end ) as "count"',
		);
	});

	test('counts the primary key with o2m filters once per row', async () => {
		const { sql } = await read('articles', {
			aggregate: { count: ['id'] },
			filter: { tags: { _some: { label: { _eq: 'news' } } } },
		});

		const compact = sql.replace(/\s+/g, ' ');

		expect(compact).toContain(
			'count( distinct case when "directus_union_articles"."version_id" is not null and "directus_union_articles"."id" is not null then "directus_union_articles"."version_id" end ) + count( distinct case when "directus_union_articles"."version_id" is null then "directus_union_articles"."id" end ) as "count->id"',
		);
	});

	test('formats aggregated version system fields like the query', async () => {
		const { items } = await read(
			'articles',
			{ aggregate: { countDistinct: ['directus_version.user_created'] }, group: ['directus_version.type'] },
			{
				responses: [
					['directus_union_articles', [{ version_type: 'draft', countDistinct: { version_user_created: 2 } }]],
				],
			},
		);

		expect(items).toEqual([
			{ directus_version: { type: 'draft' }, countDistinct: { 'directus_version.user_created': 2 } },
		]);
	});

	test('counts items and versions', async () => {
		const { items, sql, bindings } = await read(
			'articles',
			{ filter: { directus_version: { type: { _eq: 'draft' } } }, aggregate: { count: ['*'] } },
			{ responses: [['directus_union_articles', [{ count: 3 }]]] },
		);

		expect(items).toEqual([{ count: 3 }]);

		expect(sql).toMatchInlineSnapshot(`
			"select
			  count(*) as "count"
			from
			  "directus_union_articles"
			where
			  "directus_union_articles"."version_type" = ?
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    "draft",
			    100,
			  ],
			]
		`);
	});
});

describe('version references', () => {
	test('reads referenced versions of m2o related items', async () => {
		const { items, sql, bindings } = await read(
			'articles',
			{ fields: ['id', 'author.name'] },
			{
				responses: [
					[
						'directus_union_articles',
						[
							{
								id: 1,
								author: null,
								version_ref_author: 7,
								version_id: 3,
								version_type: 'draft',
							},
						],
					],
					['directus_union_authors', [{ id: 2, name: 'Jane', version_id: 7 }]],
				],
			},
		);

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."author",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?

			select
			  "directus_union_authors"."name",
			  "directus_union_authors"."id",
			  "directus_union_authors"."version_id",
			  "directus_union_authors"."version_name",
			  "directus_union_authors"."version_type",
			  "directus_union_authors"."version_date_created",
			  "directus_union_authors"."version_date_updated",
			  "directus_union_authors"."version_user_created",
			  "directus_union_authors"."version_user_updated"
			from
			  "directus_union_authors"
			where
			  "directus_union_authors"."version_id" in (?)
			order by
			  "directus_union_authors"."version_id" asc,
			  "directus_union_authors"."id" asc"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    100,
			  ],
			  [
			    "published",
			    "published",
			    7,
			  ],
			]
		`);

		expect(items[0]!['author']).toEqual({ name: 'Jane' });
	});

	test('reads live and versioned o2m related items of versions', async () => {
		const { items, sql, bindings } = await read(
			'articles',
			{ fields: ['id', 'tags.label'] },
			{
				responses: [
					['directus_union_articles', [{ id: 1, version_id: 3, version_type: 'draft' }]],
					[
						'directus_union_tags',
						[
							{ id: 10, label: 'live', version_type: 'published', version_ref_article: 3 },
							{
								id: 11,
								label: 'draft',
								version_id: 12,
								version_type: 'draft',
								version_ref_article: 3,
							},
						],
					],
				],
			},
		);

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?

			select
			  "directus_union_tags"."label",
			  "directus_union_tags"."article",
			  "directus_union_tags"."id",
			  "directus_union_tags"."version_id",
			  "directus_union_tags"."version_name",
			  "directus_union_tags"."version_type",
			  "directus_union_tags"."version_date_created",
			  "directus_union_tags"."version_date_updated",
			  "directus_union_tags"."version_user_created",
			  "directus_union_tags"."version_user_updated",
			  "directus_union_tags"."version_ref_article"
			from
			  "directus_union_tags"
			where
			  "directus_union_tags"."version_ref_article" in (?)
			order by
			  "directus_union_tags"."id" asc,
			  "directus_union_tags"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    100,
			  ],
			  [
			    "published",
			    "published",
			    3,
			    25000,
			  ],
			]
		`);

		expect(items[0]!['tags']).toEqual([{ label: 'live' }, { label: 'draft' }]);
	});

	test('only adds o2m related items linked to a version of their parent to that version', async () => {
		const { items } = await read(
			'articles',
			{ fields: ['id', 'tags.article.title'] },
			{
				responses: [
					[
						'directus_union_articles',
						[
							{ id: 1, version_type: 'published' },
							{ id: 1, version_id: 3, version_type: 'draft' },
						],
					],
					['directus_union_tags', [{ id: 10, article: null, version_type: 'published', version_ref_article: 3 }]],
					['directus_union_articles', [{ id: 1, title: 'draft', version_id: 3, version_type: 'draft' }]],
				],
			},
		);

		expect(items.map((item) => item['tags'])).toEqual([[], [{ article: { title: 'draft' } }]]);
	});

	test('only returns the reference to versions of m2o related items without subfields', async () => {
		const { items, sql } = await read(
			'articles',
			{ fields: ['id', 'author'] },
			{
				responses: [
					['directus_union_articles', [{ id: 1, author: null, version_ref_author: 7, version_type: 'draft' }]],
				],
			},
		);

		expect(sql).not.toContain('directus_union_authors');
		expect(items[0]!['author']).toEqual({ directus_version: 7 });
	});

	test('only returns keys and version ids of o2m related items without subfields', async () => {
		const { items } = await read(
			'articles',
			{ fields: ['id', 'tags'] },
			{
				responses: [
					['directus_union_articles', [{ id: 1, version_id: 3, version_type: 'draft' }]],
					[
						'directus_union_tags',
						[
							{ id: 10, version_type: 'published', version_ref_article: 3 },
							{ id: null, version_id: 12, version_type: 'draft', version_ref_article: 3 },
						],
					],
				],
			},
		);

		expect(items[0]!['tags']).toEqual([10, { directus_version: 12 }]);
	});

	test('reads only live o2m related items of published items', async () => {
		const { sql, bindings } = await read(
			'articles',
			{ fields: ['id', 'tags.label'] },
			{
				responses: [['directus_union_articles', [{ id: 1, version_id: 3, version_type: 'published' }]]],
			},
		);

		expect(sql.split('\n\n')[1]).toContain(`"directus_union_tags"."article" in (?)`);
		expect(sql.split('\n\n')[1]).not.toContain('"directus_union_tags"."version_ref_article" in');
		expect(bindings[1]).toEqual(['published', 'published', 1, 'published', 25000]);
	});

	test('links m2o related items through the live key, or the version reference without one', async () => {
		const { items, bindings } = await read(
			'articles',
			{ fields: ['id', 'author.name'] },
			{
				responses: [
					[
						'directus_union_articles',
						[
							{ id: 1, author: 2, version_type: 'published' },
							{
								id: 1,
								author: null,
								version_ref_author: 7,
								version_id: 3,
								version_type: 'draft',
							},
							{
								id: 4,
								author: null,
								version_ref_author: 9,
								version_id: 5,
								version_type: 'draft',
							},
						],
					],
					[
						'directus_union_authors',
						[
							{ id: 2, name: 'Live', version_id: 9, version_type: 'published' },
							{ id: 2, name: 'Draft', version_id: 7, version_type: 'draft' },
						],
					],
				],
			},
		);

		expect(bindings[1]).toEqual(['published', 'published', 2, 'published', 7, 9]);

		// A reference to the published version resolves to the live item
		expect(items.map((item) => item['author'])).toEqual([{ name: 'Live' }, { name: 'Draft' }, { name: 'Live' }]);
	});

	test('links aliased m2o related items of the same field after the first one is merged', async () => {
		const authors: Record<string, unknown>[] = [
			{ id: 2, name: 'Live', version_id: 9, version_type: 'published' },
			{ id: 2, name: 'Draft', version_id: 7, version_type: 'draft' },
		];

		const { items, bindings } = await read(
			'articles',
			{ fields: ['id', 'author.name', 'writer.name'], alias: { writer: 'author' } },
			{
				responses: [
					[
						'directus_union_articles',
						[
							{ id: 1, author: 2, version_type: 'published' },
							{
								id: 1,
								author: null,
								version_ref_author: 7,
								version_id: 3,
								version_type: 'draft',
							},
						],
					],
					['directus_union_authors', authors],
					['directus_union_authors', authors],
				],
			},
		);

		expect(bindings[2]).toEqual(bindings[1]);

		expect(items.map((item) => [item['author'], item['writer']])).toEqual([
			[{ name: 'Live' }, { name: 'Live' }],
			[{ name: 'Draft' }, { name: 'Draft' }],
		]);
	});

	test('applies deep queries with version system fields to versions of related items', async () => {
		const { sql, items } = await read(
			'articles',
			{
				fields: ['id', 'tags.label', 'tags.directus_version.date_created'],
				deep: {
					tags: {
						_filter: { directus_version: { type: { _eq: 'draft' } } },
						_sort: ['-directus_version.date_created'],
					},
				},
			} as Query,
			{
				responses: [
					['directus_union_articles', [{ id: 1, version_id: 3, version_type: 'draft' }]],
					[
						'directus_union_tags',
						[
							{
								id: 11,
								label: 'old',
								version_id: 12,
								version_type: 'draft',
								version_date_created: '2026-01-01',
								version_ref_article: 3,
							},
							{
								id: 13,
								label: 'new',
								version_id: 14,
								version_type: 'draft',
								version_date_created: '2026-02-01',
								version_ref_article: 3,
							},
						],
					],
				],
			},
		);

		expect(sql.split('\n\n')[1]).toContain(`"directus_union_tags"."version_type" = ?`);
		expect(sql.split('\n\n')[1]).toContain(`order by\n  "directus_union_tags"."version_date_created" desc`);

		expect(items[0]!['tags']).toEqual([
			{ label: 'new', directus_version: { date_created: '2026-02-01T00:00:00.000Z' } },
			{ label: 'old', directus_version: { date_created: '2026-01-01T00:00:00.000Z' } },
		]);
	});

	test('reads versions referenced by versions of related items', async () => {
		const { items } = await read(
			'tags',
			{ fields: ['label', 'article.author.name', 'article.directus_version.id'] },
			{
				responses: [
					[
						'directus_union_tags',
						[{ id: 11, label: 'draft', version_ref_article: 3, version_id: 12, version_type: 'draft' }],
					],
					[
						'directus_union_articles',
						[{ id: null, author: null, version_ref_author: 7, version_id: 3, version_type: 'draft' }],
					],
					['directus_union_authors', [{ id: null, name: 'Jane', version_id: 7, version_type: 'draft' }]],
				],
			},
		);

		expect(items).toEqual([{ label: 'draft', article: { author: { name: 'Jane' }, directus_version: 3 } }]);
	});

	test("reads linked o2m related items in collections that aren't versioned", async () => {
		const { items } = await read(
			'articles',
			{ fields: ['id', 'comments.body', 'comments.directus_version.type'] },
			{
				responses: [
					['directus_union_articles', [{ id: 1, version_id: 3, version_type: 'draft' }]],
					['directus_union_comments', [{ id: 5, body: 'Hi', version_type: 'published', version_ref_article: 3 }]],
				],
			},
		);

		expect(items[0]!['comments']).toEqual([{ body: 'Hi', directus_version: { type: 'published' } }]);
	});

	test('reads a2o related items through the live key, or the version reference without one', async () => {
		const { items, sql, bindings } = await read(
			'posts',
			{ fields: ['id', 'item:authors.name', 'item:categories.name'] },
			{
				responses: [
					[
						'directus_union_posts',
						[
							{ id: 1, collection: 'authors', item: '2', version_type: 'published' },
							{
								id: 1,
								collection: 'authors',
								item: null,
								version_ref_item: 7,
								version_id: 3,
								version_type: 'draft',
							},
							{
								id: 4,
								collection: 'authors',
								item: null,
								version_ref_item: 9,
								version_id: 5,
								version_type: 'draft',
							},
							{ id: 6, collection: 'categories', item: '5', version_type: 'published' },
						],
					],
					[
						'directus_union_authors',
						[
							{ id: 2, name: 'Live', version_id: 9, version_type: 'published' },
							{ id: 2, name: 'Draft', version_id: 7, version_type: 'draft' },
						],
					],
					['directus_union_categories', [{ id: 5, name: 'News', version_type: 'published' }]],
				],
			},
		);

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_posts"."id",
			  "directus_union_posts"."item",
			  "directus_union_posts"."collection",
			  "directus_union_posts"."version_id",
			  "directus_union_posts"."version_name",
			  "directus_union_posts"."version_type",
			  "directus_union_posts"."version_date_created",
			  "directus_union_posts"."version_date_updated",
			  "directus_union_posts"."version_user_created",
			  "directus_union_posts"."version_user_updated",
			  "directus_union_posts"."version_ref_item"
			from
			  "directus_union_posts"
			order by
			  "directus_union_posts"."id" asc,
			  "directus_union_posts"."version_id" asc
			limit
			  ?

			select
			  "directus_union_authors"."name",
			  "directus_union_authors"."id",
			  "directus_union_authors"."version_id",
			  "directus_union_authors"."version_name",
			  "directus_union_authors"."version_type",
			  "directus_union_authors"."version_date_created",
			  "directus_union_authors"."version_date_updated",
			  "directus_union_authors"."version_user_created",
			  "directus_union_authors"."version_user_updated"
			from
			  "directus_union_authors"
			where
			  (
			    (
			      "directus_union_authors"."id" in (?)
			      and "directus_union_authors"."version_type" = ?
			    )
			    or "directus_union_authors"."version_id" in (?, ?)
			  )
			order by
			  "directus_union_authors"."version_id" asc,
			  "directus_union_authors"."id" asc

			select
			  "directus_union_categories"."name",
			  "directus_union_categories"."id",
			  "directus_union_categories"."version_id",
			  "directus_union_categories"."version_name",
			  "directus_union_categories"."version_type",
			  "directus_union_categories"."version_date_created",
			  "directus_union_categories"."version_date_updated",
			  "directus_union_categories"."version_user_created",
			  "directus_union_categories"."version_user_updated"
			from
			  "directus_union_categories"
			where
			  (
			    "directus_union_categories"."id" in (?)
			    and "directus_union_categories"."version_type" = ?
			  )
			order by
			  "directus_union_categories"."version_id" asc,
			  "directus_union_categories"."id" asc"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    100,
			  ],
			  [
			    "published",
			    "published",
			    2,
			    "published",
			    7,
			    9,
			  ],
			  [
			    5,
			    "published",
			  ],
			]
		`);

		// A reference to the published version resolves to the live item
		expect(items.map((item) => item['item'])).toEqual([
			{ name: 'Live' },
			{ name: 'Draft' },
			{ name: 'Live' },
			{ name: 'News' },
		]);
	});

	test("reads a2o related items of collections that aren't versioned by their live key", async () => {
		const { items, bindings } = await read(
			'posts',
			{ fields: ['id', 'item:authors.name', 'item:categories.name'] },
			{
				responses: [
					['directus_union_posts', [{ id: 1, collection: 'categories', item: '5', version_type: 'published' }]],
					['directus_union_categories', [{ id: 5, name: 'News', version_type: 'published' }]],
				],
			},
		);

		expect(bindings[2]).toEqual([5, 'published']);
		expect(items[0]!['item']).toEqual({ name: 'News' });
	});

	test('links a2o fields to versions by their reference column', () => {
		const db = knex.default({ client: CLIENTS.postgres });

		expect(withVersioning(db, builtSchema).versioning!['posts']!.references).toEqual({ item: 'version_ref_item' });
	});

	test('returns version system fields of a2o related items', async () => {
		const { items, sql } = await read(
			'posts',
			{ fields: ['id', 'item:authors.directus_version.type', 'item:categories.name'] },
			{
				responses: [
					[
						'directus_union_posts',
						[
							{
								id: 1,
								collection: 'authors',
								item: null,
								version_ref_item: 7,
								version_id: 3,
								version_type: 'draft',
							},
						],
					],
					['directus_union_authors', [{ id: 2, name: 'Draft', version_id: 7, version_type: 'draft' }]],
				],
			},
		);

		// Only the primary key is selected next to the system columns, as no other field of authors is requested
		expect(sql).toContain('select\n  "directus_union_authors"."id",\n  "directus_union_authors"."version_id"');
		expect(items[0]!['item']).toEqual({ directus_version: { type: 'draft' } });
	});
});

describe('related version system fields', () => {
	test('returns the system fields of the published version of live m2o related items', async () => {
		const { items } = await read(
			'articles',
			{ fields: ['id', 'author.directus_version.date_updated'] },
			{
				responses: [
					['directus_union_articles', [{ id: 1, author: 2, version_type: 'published' }]],
					[
						'directus_union_authors',
						[
							{
								id: 2,
								version_id: 9,
								version_type: 'published',
								version_date_updated: '2026-03-01',
							},
						],
					],
				],
			},
		);

		expect(items[0]!['author']).toEqual({ directus_version: { date_updated: '2026-03-01T00:00:00.000Z' } });
	});
});

describe('a2o filter', () => {
	test('matches version system fields of the live item of a versioned collection against its published version', async () => {
		const { sql } = await read('posts', {
			fields: ['id'],
			filter: { 'item:authors': { directus_version: { name: { _eq: 'Spring' } } } },
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_posts"."id",
			  "directus_union_posts"."version_id",
			  "directus_union_posts"."version_name",
			  "directus_union_posts"."version_type",
			  "directus_union_posts"."version_date_created",
			  "directus_union_posts"."version_date_updated",
			  "directus_union_posts"."version_user_created",
			  "directus_union_posts"."version_user_updated",
			  "directus_union_posts"."version_ref_item"
			from
			  "directus_union_posts"
			  left join "authors" as "umwod" on "directus_union_posts"."collection" = ?
			  and "directus_union_posts"."item" = CAST("umwod"."id" AS CHAR(255))
			  left join "directus_shadow_authors" as "fsyky" on "umwod"."id" = "fsyky"."id"
			  and "fsyky"."version_type" = ?
			  left join "directus_shadow_authors" as "rpxmn" on "directus_union_posts"."collection" = ?
			  and "directus_union_posts"."version_ref_item" = "rpxmn"."version_id"
			where
			  (
			    (
			      ("fsyky"."version_name" = ?)
			      or (
			        "directus_union_posts"."item" is null
			        and "rpxmn"."version_name" = ?
			      )
			    )
			  )
			order by
			  "directus_union_posts"."id" asc,
			  "directus_union_posts"."version_id" asc
			limit
			  ?"
		`);
	});

	test('matches the live item of the collection or the referenced version of it', async () => {
		const { sql, bindings } = await read('posts', {
			fields: ['id'],
			filter: { 'item:authors': { name: { _eq: 'Jane' } } },
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_posts"."id",
			  "directus_union_posts"."version_id",
			  "directus_union_posts"."version_name",
			  "directus_union_posts"."version_type",
			  "directus_union_posts"."version_date_created",
			  "directus_union_posts"."version_date_updated",
			  "directus_union_posts"."version_user_created",
			  "directus_union_posts"."version_user_updated",
			  "directus_union_posts"."version_ref_item"
			from
			  "directus_union_posts"
			  left join "authors" as "zpkzs" on "directus_union_posts"."collection" = ?
			  and "directus_union_posts"."item" = CAST("zpkzs"."id" AS CHAR(255))
			  left join "directus_shadow_authors" as "qgcju" on "directus_union_posts"."collection" = ?
			  and "directus_union_posts"."version_ref_item" = "qgcju"."version_id"
			where
			  (
			    (
			      "zpkzs"."name" = ?
			      or (
			        "directus_union_posts"."item" is null
			        and "qgcju"."name" = ?
			      )
			    )
			  )
			order by
			  "directus_union_posts"."id" asc,
			  "directus_union_posts"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    "authors",
			    "authors",
			    "Jane",
			    "Jane",
			    100,
			  ],
			]
		`);
	});

	test('applies version system fields to the referenced version and the published live item', async () => {
		const { sql } = await read('posts', {
			fields: ['id'],
			filter: { 'item:authors': { directus_version: { type: { _eq: 'draft' } } } },
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_posts"."id",
			  "directus_union_posts"."version_id",
			  "directus_union_posts"."version_name",
			  "directus_union_posts"."version_type",
			  "directus_union_posts"."version_date_created",
			  "directus_union_posts"."version_date_updated",
			  "directus_union_posts"."version_user_created",
			  "directus_union_posts"."version_user_updated",
			  "directus_union_posts"."version_ref_item"
			from
			  "directus_union_posts"
			  left join "authors" as "vwuiw" on "directus_union_posts"."collection" = ?
			  and "directus_union_posts"."item" = CAST("vwuiw"."id" AS CHAR(255))
			  left join "directus_shadow_authors" as "cwwlw" on "directus_union_posts"."collection" = ?
			  and "directus_union_posts"."version_ref_item" = "cwwlw"."version_id"
			where
			  (
			    (
			      (1 = ?)
			      or (
			        "directus_union_posts"."item" is null
			        and "cwwlw"."version_type" = ?
			      )
			    )
			  )
			order by
			  "directus_union_posts"."id" asc,
			  "directus_union_posts"."version_id" asc
			limit
			  ?"
		`);
	});

	test("only matches live items of collections that aren't versioned", async () => {
		const { sql } = await read('posts', {
			fields: ['id'],
			filter: { 'item:categories': { name: { _eq: 'News' } } },
		});

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_posts"."id",
			  "directus_union_posts"."version_id",
			  "directus_union_posts"."version_name",
			  "directus_union_posts"."version_type",
			  "directus_union_posts"."version_date_created",
			  "directus_union_posts"."version_date_updated",
			  "directus_union_posts"."version_user_created",
			  "directus_union_posts"."version_user_updated",
			  "directus_union_posts"."version_ref_item"
			from
			  "directus_union_posts"
			  left join "categories" as "hppgs" on "directus_union_posts"."collection" = ?
			  and "directus_union_posts"."item" = CAST("hppgs"."id" AS CHAR(255))
			where
			  "hppgs"."name" = ?
			order by
			  "directus_union_posts"."id" asc,
			  "directus_union_posts"."version_id" asc
			limit
			  ?"
		`);
	});

	test('requires read access to the shadow tables of referenced versions', async () => {
		const db = knex.default({ client: CLIENTS.postgres });
		const context = { knex: db, schema: withVersioning(db, builtSchema) };

		const shadows = shadowFields('posts', { filter: { 'item:authors': { name: { _eq: 'Jane' } } } }, context);

		expect(shadows).toEqual({ directus_shadow_posts: ['item'], directus_shadow_authors: ['name'] });
	});
});

describe('permissions', () => {
	test('limits version rows to the permissions of the shadow table', async () => {
		const { sql, bindings } = await read(
			'articles',
			{ fields: ['id', 'title'] },
			{
				permissions: [
					{ collection: 'articles', fields: ['id', 'title'] },
					{
						collection: 'directus_shadow_articles',
						permissions: { version_user_created: { _eq: 'user' } },
						fields: ['id'],
					},
				],
			},
		);

		expect(sql).toMatchInlineSnapshot(`
			"select
			  (
			    CASE
			      WHEN (
			        ("directus_union_articles"."version_type" = ?)
			        or (
			          "directus_union_articles"."version_user_created" = ?
			          and not "directus_union_articles"."version_type" = ?
			        )
			      ) THEN "directus_union_articles"."id"
			    END
			  ) AS "id",
			  (
			    CASE
			      WHEN (("directus_union_articles"."version_type" = ?)) THEN "directus_union_articles"."title"
			    END
			  ) AS "title",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			where
			  (
			    ("directus_union_articles"."version_type" = ?)
			    or (
			      "directus_union_articles"."version_user_created" = ?
			      and not "directus_union_articles"."version_type" = ?
			    )
			  )
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "user",
			    "published",
			    "published",
			    "published",
			    "published",
			    "published",
			    "user",
			    "published",
			    100,
			  ],
			]
		`);
	});

	test('rejects filters on fields of versions of related items without access to them', async () => {
		const permissions = (fields: string[]) => [
			{ collection: 'articles', fields: ['*'] },
			{ collection: 'authors', fields: ['*'] },
			{ collection: 'directus_shadow_articles', fields: ['*'] },
			{ collection: 'directus_shadow_authors', fields },
		];

		const query = { fields: ['id'], filter: { author: { name: { _eq: 'Jane' } } } };

		await expect(read('articles', query, { permissions: permissions(['id']) })).rejects.toThrow(
			'You don\'t have permission to access field "name" in collection "directus_shadow_authors" or it does not exist. Queried in root.',
		);

		await expect(read('articles', query, { permissions: permissions(['name']) })).resolves.toBeDefined();
	});

	test('rejects filtering and sorting version rows on fields of the shadow table without access to them', async () => {
		const permissions = (fields: string[]) => [
			{ collection: 'articles', fields: ['*'] },
			{ collection: 'directus_shadow_articles', fields },
		];

		for (const query of [
			{ fields: ['id'], filter: { title: { _eq: 'secret' } } },
			{ fields: ['id'], sort: ['-title'] },
		]) {
			await expect(read('articles', query, { permissions: permissions(['id']) })).rejects.toThrow(
				'You don\'t have permission to access field "title" in collection "directus_shadow_articles" or it does not exist. Queried in root.',
			);

			await expect(read('articles', query, { permissions: permissions(['id', 'title']) })).resolves.toBeDefined();
		}
	});

	test('reads version references with the access cases of their m2o field', async () => {
		const { sql } = await read(
			'articles',
			{ fields: ['id', 'author'] },
			{
				permissions: [
					{ collection: 'articles', fields: ['*'] },
					{ collection: 'directus_shadow_articles', fields: ['id'] },
				],
			},
		);

		expect(sql).toContain('THEN "directus_union_articles"."version_ref_author"');
		expect(sql).not.toContain('"directus_union_articles"."version_ref_author",');
	});

	test('reads only versions with access to only the shadow table', async () => {
		const { sql, bindings } = await read(
			'articles',
			{ fields: ['*'] },
			{ permissions: [{ collection: 'directus_shadow_articles', fields: ['id', 'title'] }] },
		);

		expect(sql).toMatchInlineSnapshot(`
			"select
			  (
			    CASE
			      WHEN (
			        (not "directus_union_articles"."version_type" = ?)
			      ) THEN "directus_union_articles"."id"
			    END
			  ) AS "id",
			  (
			    CASE
			      WHEN (
			        (not "directus_union_articles"."version_type" = ?)
			      ) THEN "directus_union_articles"."title"
			    END
			  ) AS "title",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			where
			  (
			    (not "directus_union_articles"."version_type" = ?)
			  )
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);

		expect(bindings).toMatchInlineSnapshot(`
			[
			  [
			    "published",
			    "published",
			    "published",
			    "published",
			    "published",
			    100,
			  ],
			]
		`);
	});

	test('returns fields only the shadow table grants as null on live items', async () => {
		const { sql } = await read(
			'articles',
			{ fields: ['id', 'title'] },
			{
				permissions: [
					{ collection: 'articles', fields: ['id'] },
					{ collection: 'directus_shadow_articles', fields: ['id', 'title'] },
				],
			},
		);

		expect(sql).toMatchInlineSnapshot(`
			"select
			  "directus_union_articles"."id",
			  (
			    CASE
			      WHEN (
			        (not "directus_union_articles"."version_type" = ?)
			      ) THEN "directus_union_articles"."title"
			    END
			  ) AS "title",
			  "directus_union_articles"."version_id",
			  "directus_union_articles"."version_name",
			  "directus_union_articles"."version_type",
			  "directus_union_articles"."version_date_created",
			  "directus_union_articles"."version_date_updated",
			  "directus_union_articles"."version_user_created",
			  "directus_union_articles"."version_user_updated",
			  "directus_union_articles"."version_ref_author"
			from
			  "directus_union_articles"
			where
			  (
			    ("directus_union_articles"."version_type" = ?)
			    or (not "directus_union_articles"."version_type" = ?)
			  )
			order by
			  "directus_union_articles"."id" asc,
			  "directus_union_articles"."version_id" asc
			limit
			  ?"
		`);
	});

	test('rejects fields neither the collection nor the shadow table grants', async () => {
		await expect(
			read(
				'articles',
				{ fields: ['id', 'title'] },
				{
					permissions: [
						{ collection: 'articles', fields: ['id'] },
						{ collection: 'directus_shadow_articles', fields: ['id'] },
					],
				},
			),
		).rejects.toThrow(
			'You don\'t have permission to access field "title" in collection "articles" or it does not exist. Queried in root.',
		);
	});

	test('rejects reading without access to the collection or the shadow table', async () => {
		await expect(
			read('articles', { fields: ['id'] }, { permissions: [{ collection: 'authors', fields: ['*'] }] }),
		).rejects.toThrow('You don\'t have permission to access collection "articles"');
	});

	test('requires access to fields filtered and sorted on for live items only with access to them', async () => {
		const shadow = { collection: 'directus_shadow_articles', fields: ['id', 'title'] };

		for (const query of [
			{ fields: ['id'], filter: { title: { _eq: 'secret' } } },
			{ fields: ['id'], sort: ['-title'] },
		]) {
			await expect(
				read('articles', query, { permissions: [{ collection: 'articles', fields: ['id'] }, shadow] }),
			).rejects.toThrow(
				'You don\'t have permission to access field "title" in collection "articles" or it does not exist. Queried in root.',
			);

			await expect(read('articles', query, { permissions: [shadow] })).resolves.toBeDefined();
		}
	});

	test('reads related versions with access to only their shadow table', async () => {
		const { items, sql } = await read(
			'articles',
			{ fields: ['id', 'author.name'] },
			{
				responses: [
					[
						'directus_union_articles',
						[{ id: 1, author: null, version_ref_author: 7, version_id: 3, version_type: 'draft' }],
					],
					['directus_union_authors', [{ id: 2, name: 'Jane', version_id: 7 }]],
				],
				permissions: [
					{ collection: 'articles', fields: ['*'] },
					{ collection: 'directus_shadow_articles', fields: ['*'] },
					{ collection: 'directus_shadow_authors', fields: ['id', 'name'] },
				],
			},
		);

		expect(sql).toContain('"directus_union_authors"');
		expect(items).toEqual([{ id: 1, author: { name: 'Jane' } }]);
	});

	test('rejects reading versions without access to the shadow table', async () => {
		await expect(
			read('articles', { fields: ['id', 'title'] }, { permissions: [{ collection: 'articles', fields: ['*'] }] }),
		).rejects.toThrow('You don\'t have permission to access collection "directus_shadow_articles"');
	});
});

describe('shadow tables', () => {
	const db = knex.default({ client: CLIENTS.postgres });
	const context = { knex: db, schema: withVersioning(db, builtSchema) };

	const shadows = (collection: string, query: Query) => shadowFields(collection, query, context);

	test('requires the shadow tables of the versioned levels of the AST, named in errors with the path of the level', () => {
		const ast = {
			type: 'root',
			name: 'articles',
			versioned: true,
			query: { sort: ['title'] },
			children: [
				{
					type: 'm2o',
					fieldKey: 'author',
					versioned: true,
					query: {},
					children: [],
					relation: { field: 'author', related_collection: 'authors' },
				},
				{
					type: 'm2o',
					fieldKey: 'category',
					query: {},
					children: [],
					relation: { field: 'category', related_collection: 'categories' },
				},
			],
			cases: [],
		} as unknown as AST;

		expect(getFieldAccess(ast, context).filter(({ collection }) => collection.startsWith('directus_shadow_'))).toEqual([
			{
				path: '',
				collection: 'directus_shadow_articles',
				checkedAs: 'read',
				fields: new Set(['title']),
				grantedBy: ['directus_shadow_articles'],
				optional: false,
			},
			{
				path: 'author',
				collection: 'directus_shadow_authors',
				checkedAs: 'read',
				fields: new Set(),
				grantedBy: ['directus_shadow_authors'],
				optional: false,
			},
		]);
	});

	test("doesn't require referenced versions for conditions on the relational field itself", () => {
		expect(shadows('articles', { filter: { author: { _null: true } } })).toEqual({
			directus_shadow_articles: ['author'],
		});
	});

	test("doesn't require referenced versions for sorting on related fields, which only sorts on live items", () => {
		expect(shadows('articles', { sort: ['author.name'] })).toEqual({ directus_shadow_articles: ['author'] });
	});

	test('requires the published versions of live related items filtered on version system fields other than type', () => {
		expect(
			shadows('articles', { filter: { tags: { _some: { directus_version: { type: { _eq: 'draft' } } } } } }),
		).toEqual({ directus_shadow_articles: ['tags'] });

		expect(
			shadows('articles', { filter: { tags: { _some: { directus_version: { date_created: { _nnull: true } } } } } }),
		).toEqual({ directus_shadow_articles: ['tags'], directus_shadow_tags: [] });
	});

	test('requires the own shadow table without fields', () => {
		expect(shadows('articles', {})).toEqual({ directus_shadow_articles: [] });
	});

	test('requires the fields sorted, grouped and filtered on from the own shadow table, without system fields', () => {
		expect(
			shadows('articles', {
				sort: ['-directus_version.date_created', 'title'],
				group: ['category'],
				filter: { _and: [{ id: { _gt: 1 } }, { directus_version: { type: { _eq: 'draft' } } }] },
			}),
		).toEqual({ directus_shadow_articles: ['id', 'title', 'category'] });
	});

	test('requires the fields of referenced versions filters read', () => {
		expect(
			shadows('articles', {
				filter: {
					_or: [{ author: { name: { _eq: 'Jane' } } }, { author: { directus_version: { type: { _eq: 'draft' } } } }],
				},
			}),
		).toEqual({ directus_shadow_articles: ['author'], directus_shadow_authors: ['name'] });
	});

	test("doesn't require shadow tables of o2m relations, which are filtered on their live items", () => {
		expect(shadows('articles', { filter: { tags: { label: { _eq: 'a' } } } })).toEqual({
			directus_shadow_articles: ['tags'],
		});
	});
});
