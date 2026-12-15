import { randomUUID } from 'node:crypto';
import { SchemaBuilder } from '@directus/schema-builder';
import type { Accountability, Filter, Query } from '@directus/types';
import { bench, describe, vi } from 'vitest';
import { createPhases } from '../__utils__/phases.js';
import { clearCache } from '../permissions/cache.js';
import { fetchRules } from '../permissions/lib/fetch-rules.js';
import { validateAst } from '../permissions/modules/validate-ast/validate-ast.js';
import { createDefaultAccountability } from '../permissions/utils/create-default-accountability.js';
import { getSchema } from '../utils/get-schema.js';
import { applyDiff } from '../utils/schema/apply-diff.js';
import { getSnapshotDiff } from '../utils/schema/get-snapshot-diff.js';
import { getSnapshot } from '../utils/schema/get-snapshot.js';
import { buildAst } from './build-ast/build-ast.js';
import runMigrations from './migrations/run.js';
import { runAst } from './run-ast/run-ast.js';
import runSeed from './seeds/run.js';
import getDatabase from './index.js';

vi.mock('@directus/env', async () => {
	const { mockUseEnv } = await import('../test-utils/env.js');
	return mockUseEnv({ CACHE_SCHEMA: false });
});

// Unlimited license: permissions with fields or filters, as the editor's, are dropped without it
vi.mock('../license/entitlements/manager.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('../license/entitlements/manager.js')>()),
	getEntitlementManager: () => ({ isEntitled: () => true, assert: async () => {}, clearCache: async () => {} }),
}));

// The services that fetch the permissions read from the global database
vi.mock('./index.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('./index.js')>();
	const { knex } = await import('knex');
	const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
	return { ...actual, default: () => db, getDatabase: () => db };
});

const ARTICLES = 500;
const AUTHORS = 50;
const COMMENTS_PER_ARTICLE = 5;
const TAGS = 20;
const TAGS_PER_ARTICLE = 3;

const db = getDatabase();

await runSeed(db);
await runMigrations(db, 'latest', false);

const snapshot = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('status').string();
		c.field('body').text();
		c.field('author').m2o('authors');
		c.field('comments').o2m('comments', 'article');
		c.field('tags').m2m('tags');
	})
	.options({ versioning: true })
	.collection('authors', (c) => {
		c.field('id').id();
		c.field('name').string();
		c.field('email').string();
	})
	.options({ versioning: true })
	.collection('comments', (c) => {
		c.field('id').id();
		c.field('text').text();
		c.field('approved').boolean();
		c.field('article').integer();
	})
	.options({ versioning: true })
	.collection('tags', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.snapshot();

// Creates the tables, their fields and relations, and the shadow and link tables of the versioned collections
const current = await getSnapshot({ database: db });
await applyDiff(current, getSnapshotDiff(current, snapshot), { database: db });

const schema = await getSchema({ database: db, bypassCache: true });

const range = <T>(length: number, fn: (i: number) => T) => Array.from({ length }, (_, i) => fn(i));

await db.batchInsert(
	'authors',
	range(AUTHORS, (i) => ({ name: `Author ${i}`, email: `author${i}@example.com` })),
	100,
);

await db.batchInsert(
	'articles',
	range(ARTICLES, (i) => ({
		title: `Article ${i}`,
		status: i % 2 ? 'published' : 'draft',
		body: 'Lorem ipsum '.repeat(50),
		author: (i % AUTHORS) + 1,
	})),
	100,
);

await db.batchInsert(
	'comments',
	range(ARTICLES * COMMENTS_PER_ARTICLE, (i) => ({
		text: `Comment ${i}`,
		approved: i % 3 !== 0,
		article: Math.floor(i / COMMENTS_PER_ARTICLE) + 1,
	})),
	100,
);

await db.batchInsert(
	'tags',
	range(TAGS, (i) => ({ name: `Tag ${i}` })),
	100,
);

await db.batchInsert(
	'articles_tags_junction',
	range(ARTICLES * TAGS_PER_ARTICLE, (i) => ({
		articles_id: Math.floor(i / TAGS_PER_ARTICLE) + 1,
		tags_id: ((i * 7) % TAGS) + 1,
	})),
	100,
);

// Versions are inserted into the shadow tables directly, as they can't be written through the services yet
const VERSION_DATE = new Date('2026-01-01T00:00:00Z').getTime();

const version = (type: 'draft' | 'published' | 'archived', i: number) => ({
	version_type: type,
	version_name: `${type} ${i}`,
	version_date_created: new Date(VERSION_DATE + i * 60_000).toISOString(),
});

await db.batchInsert(
	'directus_shadow_authors',
	[
		...range(AUTHORS / 5, (i) => ({
			...version('draft', i),
			id: i + 1,
			name: `Author ${i} (draft)`,
			email: `author${i}@example.com`,
		})),
		...range(AUTHORS / 10, (i) => ({ ...version('draft', i), name: `New author ${i}`, email: `new${i}@example.com` })),
	],
	100,
);

const draftAuthors = await db('directus_shadow_authors').whereNull('id').pluck('version_id');

await db.batchInsert(
	'directus_shadow_articles',
	[
		// Drafts of every 4th article
		...range(ARTICLES / 4, (i) => ({
			...version('draft', i),
			id: i * 4 + 1,
			title: `Article ${i * 4} (draft)`,
			status: 'draft',
			body: 'Lorem ipsum '.repeat(50),
			author: (i % AUTHORS) + 1,
		})),
		// The published version of every 10th article, which the live item stands for
		...range(ARTICLES / 10, (i) => ({
			...version('published', i),
			id: i * 10 + 1,
			title: `Article ${i * 10}`,
			status: i % 2 ? 'published' : 'draft',
			body: 'Lorem ipsum '.repeat(50),
			author: ((i * 10) % AUTHORS) + 1,
		})),
		// Archived versions of items that were deleted
		...range(ARTICLES / 20, (i) => ({
			...version('archived', i),
			id: ARTICLES + i + 1,
			title: `Deleted article ${i}`,
			status: 'published',
			body: 'Lorem ipsum '.repeat(50),
			author: (i % AUTHORS) + 1,
		})),
		// Drafts of new articles, half of them by a new author
		...range(ARTICLES / 10, (i) => ({
			...version('draft', i),
			title: `New article ${i}`,
			status: 'draft',
			body: 'Lorem ipsum '.repeat(50),
			...(i % 2 ? { version_ref_author: draftAuthors[i % draftAuthors.length] } : { author: (i % AUTHORS) + 1 }),
		})),
	],
	100,
);

const draftArticles = await db('directus_shadow_articles').where('version_type', 'draft').select('version_id', 'id');

await db.batchInsert(
	'directus_shadow_comments',
	draftArticles.flatMap(({ version_id, id }, i) =>
		range(2, (j) => ({
			...version('draft', i * 2 + j),
			text: `Draft comment ${i * 2 + j}`,
			approved: j === 0,
			article: id,
			version_ref_article: version_id,
		})),
	),
	100,
);

type Rule = { collection: string; fields?: string[]; filter?: Filter };

/** A user with a role whose policies hold the given read rules, the first policy is attached to the role, the rest to the user */
async function createUser(name: string, email: string, policies: Rule[][]): Promise<Accountability> {
	const role = randomUUID();
	const user = randomUUID();

	await db('directus_roles').insert({ id: role, name });

	await db('directus_users').insert({ id: user, role, email, status: 'active' });

	for (const [index, rules] of policies.entries()) {
		const policy = randomUUID();

		await db('directus_policies').insert({
			id: policy,
			name: `${name} ${index}`,
			admin_access: false,
			app_access: false,
			enforce_tfa: false,
		});

		await db('directus_access').insert({ id: randomUUID(), policy, ...(index === 0 ? { role } : { user }) });

		await db('directus_permissions').insert(
			rules.map(({ collection, fields = ['*'], filter = {} }) => ({
				policy,
				collection,
				action: 'read',
				fields: fields.join(','),
				permissions: JSON.stringify(filter),
			})),
		);
	}

	return createDefaultAccountability({ user, role, roles: [role], admin: false, app: false });
}

const users = {
	admin: createDefaultAccountability({ admin: true }),

	/** Every collection without any restrictions */
	viewer: await createUser('Viewer', 'viewer@example.com', [
		[
			'articles',
			'authors',
			'comments',
			'tags',
			'articles_tags_junction',
			'directus_shadow_articles',
			'directus_shadow_authors',
			'directus_shadow_comments',
		].map((collection) => ({ collection })),
	]),

	/** Overlapping rules over two policies with field restrictions, dynamic variables and relational filters */
	editor: await createUser('Editor', 'author1@example.com', [
		[
			{
				collection: 'articles',
				fields: ['id', 'title', 'status', 'author', 'comments', 'tags'],
				filter: { status: { _eq: 'published' } },
			},
			{ collection: 'articles', filter: { author: { email: { _eq: '$CURRENT_USER.email' } } } },
			{ collection: 'authors', fields: ['id', 'name'] },
			{
				collection: 'comments',
				filter: { _and: [{ approved: { _eq: true } }, { article: { status: { _eq: 'published' } } }] },
			},
			{ collection: 'tags' },
			{ collection: 'articles_tags_junction' },
			{ collection: 'directus_shadow_articles', filter: { author: { email: { _eq: '$CURRENT_USER.email' } } } },
			{
				collection: 'directus_shadow_articles',
				fields: ['id', 'title', 'author'],
				filter: { status: { _eq: 'draft' } },
			},
			{ collection: 'directus_shadow_authors', fields: ['id', 'name'] },
			{ collection: 'directus_shadow_comments', filter: { approved: { _eq: true } } },
		],
		[
			{
				collection: 'articles',
				fields: ['id', 'title', 'body'],
				filter: { comments: { _some: { text: { _contains: '7' } } } },
			},
			{ collection: 'authors', fields: ['email'], filter: { id: { _in: [1, 2, 3] } } },
			{ collection: 'comments', filter: { article: { author: { email: { _eq: '$CURRENT_USER.email' } } } } },
			{ collection: 'tags', filter: { name: { _nstarts_with: 'Tag 1' } } },
		],
	]),
};

type Scenario = { name: string; collection: string; query: Query };

const queries: Scenario[] = [
	{ name: 'flat', collection: 'articles', query: { fields: ['*'], limit: 100 } },
	{ name: 'nested m2o + o2m', collection: 'articles', query: { fields: ['*', 'author.*', 'comments.*'], limit: 100 } },
	{
		name: 'three levels with m2m',
		collection: 'articles',
		query: {
			fields: ['id', 'title', 'tags.tags_id.name', 'comments.text', 'comments.article.author.name'],
			limit: 100,
		},
	},
	{
		name: 'deep relational filter',
		collection: 'articles',
		query: {
			fields: ['id', 'title', 'author.name'],
			filter: {
				_and: [
					{
						_or: [{ author: { name: { _contains: '1' } } }, { comments: { _some: { text: { _contains: '42' } } } }],
					},
					{ tags: { _some: { tags_id: { name: { _in: ['Tag 3', 'Tag 5', 'Tag 8'] } } } } },
					{ comments: { _none: { approved: { _eq: false }, text: { _ends_with: '0' } } } },
				],
			},
			sort: ['-author.name', 'id'],
			limit: 100,
		},
	},
	{
		name: 'deep query on nested o2m and m2m',
		collection: 'articles',
		query: {
			fields: ['id', 'title', 'comments.id', 'comments.text', 'tags.tags_id.name'],
			deep: {
				comments: { _filter: { approved: { _eq: true } }, _sort: ['-id'], _limit: 3 },
				tags: { _filter: { tags_id: { name: { _neq: 'Tag 0' } } } },
			},
			limit: 100,
		},
	},
	{
		name: 'search',
		collection: 'articles',
		query: { fields: ['id', 'title', 'author.name'], search: 'Article 1', limit: 100 },
	},
	{
		name: 'grouped aggregate',
		collection: 'articles',
		query: { aggregate: { count: ['*'], countDistinct: ['author'] }, group: ['status'] },
	},
];

const versionedQueries: Scenario[] = [
	...queries.map((scenario) => ({
		...scenario,
		name: `versioned ${scenario.name}`,
		query: { ...scenario.query, version: true },
	})),
	{
		name: 'versioned filter and sort on version fields',
		collection: 'articles',
		query: {
			version: true,
			fields: ['id', 'title', 'directus_version.*', 'author.name', 'author.directus_version.type'],
			filter: {
				directus_version: { type: { _in: ['draft', 'archived'] } },
				author: { name: { _contains: '1' } },
			},
			sort: ['-directus_version.date_created'],
			limit: 100,
		},
	},
];

const variants: { name: string; accountability: Accountability; cold?: boolean }[] = [
	{ name: 'admin', accountability: users.admin },
	{ name: 'viewer', accountability: users.viewer },
	{ name: 'editor', accountability: users.editor },
	{ name: 'editor, cold permission cache', accountability: users.editor, cold: true },
];

describe.each([...queries, ...versionedQueries])('read: $name', ({ name, collection, query }) => {
	for (const { name: variant, accountability, cold } of variants) {
		const { phase, options } = createPhases(`read: ${name} › ${variant}`);

		bench(
			variant,
			async () => {
				if (cold) await clearCache();

				const context = { knex: db, schema };

				const access = await phase('fetch', () =>
					fetchRules({ accountability, resolveDynamicVariables: true }, context),
				);

				const ast = await phase('build', () => buildAst({ collection, query }, { schema, access }));
				const validated = await phase('validate', () => validateAst(ast, { action: 'read' }, { schema, access }));

				await phase('run', () =>
					runAst(validated, { stripNonRequested: true }, { schema, knex: db, access, accountability }),
				);
			},
			{ ...options, time: 1_000 },
		);
	}
});
