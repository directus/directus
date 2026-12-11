import {
	aggregate,
	createDirectus,
	createItem,
	deleteItem,
	readItem,
	readItems,
	rest,
	staticToken,
} from '@directus/sdk';
import { port } from '@utils/constants.js';
import { directusError } from '@utils/errors.js';
import { useSnapshot } from '@utils/use-snapshot.js';
import { sortBy } from 'lodash-es';
import { afterAll, expect, test } from 'vitest';
import type { Schema } from './schema.d.ts';
import { snapshot } from './snapshot.js';
import { insertVersion, knex, LINK, readWithMeta, SHADOW } from './versions.js';

const api = createDirectus<Schema>(`http://localhost:${port}`).with(rest()).with(staticToken('admin'));
const { collections } = await useSnapshot<Schema>(api, snapshot);

afterAll(async () => {
	await knex.destroy();
});

// Versions can't be written through the API yet, so they are inserted into the shadow tables directly

const author = await api.request(createItem(collections.authors, { name: 'Live author' }));

// A live item that never had versions
const alpha = await api.request(createItem(collections.posts, { title: 'Alpha', views: 10, author: author.id }));

// A live item that was published from a version
const { id: beta } = await api.request(createItem(collections.posts, { title: 'Beta', views: 20 }));

const betaVersion = await insertVersion(collections.posts, {
	id: beta,
	title: 'Beta',
	views: 20,
	version_type: 'published',
});

// An archived item, whose live item is gone
const { id: delta } = await api.request(createItem(collections.posts, { title: 'Delta', views: 40 }));
await api.request(deleteItem(collections.posts, delta));

const deltaVersion = await insertVersion(collections.posts, {
	id: delta,
	title: 'Delta',
	views: 40,
	version_type: 'archived',
});

// Drafts: one without an item, one of the Beta item and one referencing a draft author
await insertVersion(collections.posts, { title: 'Gamma', views: 30 });
await insertVersion(collections.posts, { id: beta, title: 'Beta draft', views: 20 });
const draftAuthor = await insertVersion(collections.authors, { name: 'Draft author' });
await insertVersion(collections.posts, { title: 'Epsilon', views: 50, version_ref_author: draftAuthor });

const read = (query: Record<string, unknown>) =>
	api.request(readItems(collections.posts, { version: 'true', ...query } as any));

test('reading without versions only returns live items', async () => {
	const items = await api.request(readItems(collections.posts, { fields: ['title'], sort: ['title'] }));

	expect(items).toEqual([{ title: 'Alpha' }, { title: 'Beta' }]);
});

test('reading with versions returns live items together with drafts and archived versions', async () => {
	const items = await read({
		fields: ['id', 'title', 'directus_version.type', 'directus_version.id'],
		sort: ['title'],
	});

	expect(items).toEqual([
		{ id: alpha.id, title: 'Alpha', directus_version: { type: 'published', id: null } },
		{ id: beta, title: 'Beta', directus_version: { type: 'published', id: betaVersion } },
		{ id: beta, title: 'Beta draft', directus_version: { type: 'draft', id: expect.any(Number) } },
		{ id: delta, title: 'Delta', directus_version: { type: 'archived', id: deltaVersion } },
		{ id: null, title: 'Epsilon', directus_version: { type: 'draft', id: expect.any(Number) } },
		{ id: null, title: 'Gamma', directus_version: { type: 'draft', id: expect.any(Number) } },
	]);
});

test('the wildcard includes the version id', async () => {
	const [item] = await read({ fields: ['*'], filter: { title: { _eq: 'Gamma' } } });

	expect(item).toMatchObject({ id: null, title: 'Gamma', views: 30, directus_version: expect.any(Number) });

	const [live] = await read({ fields: ['*'], filter: { title: { _eq: 'Alpha' } } });

	expect(live).toMatchObject({ title: 'Alpha', directus_version: null });
});

test('the nested wildcard includes the version system fields and the version id of related items', async () => {
	const [item] = await read({ fields: ['*.*'], filter: { title: { _eq: 'Epsilon' } } });

	expect(item).toMatchObject({
		title: 'Epsilon',
		directus_version: { type: 'draft', id: expect.any(Number) },
		author: { name: 'Draft author', directus_version: draftAuthor },
	});
});

test('directus_version without a key returns the version id', async () => {
	expect(await read({ fields: ['title', 'directus_version'], filter: { title: { _eq: 'Beta' } } })).toEqual([
		{ title: 'Beta', directus_version: betaVersion },
	]);
});

test('filters, sorts and paginates on the version system fields', async () => {
	const drafts = { directus_version: { type: { _eq: 'draft' } } };

	expect(await read({ fields: ['title'], filter: drafts, sort: ['-directus_version.id'] })).toEqual([
		{ title: 'Epsilon' },
		{ title: 'Beta draft' },
		{ title: 'Gamma' },
	]);

	expect(await read({ fields: ['title'], filter: drafts, sort: ['-directus_version.id'], limit: 1, page: 2 })).toEqual([
		{ title: 'Beta draft' },
	]);

	expect(
		await read({
			fields: ['title'],
			filter: {
				_or: [{ directus_version: { id: { _null: true } } }, { directus_version: { type: { _eq: 'archived' } } }],
			},
			sort: ['title'],
		}),
	).toEqual([{ title: 'Alpha' }, { title: 'Delta' }]);

	expect(await read({ fields: ['title'], search: 'Gamm' })).toEqual([{ title: 'Gamma' }]);
});

test('rejects unknown version system fields', async () => {
	await expect(read({ fields: ['directus_version.nope'] })).rejects.toMatchObject(directusError('FORBIDDEN'));

	await expect(read({ filter: { directus_version: { nope: { _eq: 1 } } } })).rejects.toMatchObject(
		directusError('FORBIDDEN'),
	);

	await expect(read({ sort: ['directus_version.nope'] })).rejects.toMatchObject(directusError('FORBIDDEN'));
});

test('rejects reading versions of a collection without versioning', async () => {
	const category = await api.request(createItem(collections.categories, { name: 'Unversioned' }));
	const query = { version: 'true' } as any;

	await expect(api.request(readItems(collections.categories, query))).rejects.toMatchObject(directusError('FORBIDDEN'));

	await expect(api.request(readItem(collections.categories, category.id, query))).rejects.toMatchObject(
		directusError('FORBIDDEN'),
	);
});

test('groups and aggregates on the version system fields', async () => {
	const grouped = await api.request(
		aggregate(collections.posts, {
			aggregate: { count: '*' },
			groupBy: ['directus_version.type'],
			query: { version: 'true', sort: ['directus_version.type'] },
		} as any),
	);

	expect(grouped.map((row: any) => ({ ...row, count: Number(row.count) }))).toEqual([
		{ directus_version: { type: 'archived' }, count: 1 },
		{ directus_version: { type: 'draft' }, count: 3 },
		{ directus_version: { type: 'published' }, count: 2 },
	]);

	const [totals] = await api.request(
		aggregate(collections.posts, {
			aggregate: { count: 'directus_version.id', sum: 'views' },
			query: { version: 'true', filter: { directus_version: { type: { _neq: 'archived' } } } },
		} as any),
	);

	// Alpha has no version, Beta draft copies the views of Beta
	expect(Number((totals as any).count['directus_version.id'])).toBe(4);
	expect(Number((totals as any).sum.views)).toBe(10 + 20 + 30 + 20 + 50);
});

test('counts versions in the response meta', async () => {
	const result = await readWithMeta('admin', collections.posts, {
		version: 'true',
		meta: '*',
		filter: { directus_version: { type: { _eq: 'draft' } } },
	} as any);

	expect(result.meta).toEqual({ total_count: 6, filter_count: 3 });
	expect(result.data).toHaveLength(3);
});

test('filters on the version system fields of related items', async () => {
	expect(
		await read({ fields: ['title'], filter: { author: { directus_version: { type: { _eq: 'draft' } } } } }),
	).toEqual([{ title: 'Epsilon' }]);

	expect(
		await read({ fields: ['title'], filter: { author: { directus_version: { type: { _eq: 'published' } } } } }),
	).toEqual([{ title: 'Alpha' }]);

	// Nested filters also apply to referenced versions of related items
	expect(await read({ fields: ['title'], filter: { author: { name: { _eq: 'Draft author' } } } })).toEqual([
		{ title: 'Epsilon' },
	]);
});

test('selects the version system fields of related items', async () => {
	const items = await read({
		fields: ['title', 'author.name', 'author.directus_version.type'],
		filter: { author: { _nnull: true } },
		sort: ['title'],
	});

	expect(items).toEqual([{ title: 'Alpha', author: { name: 'Live author', directus_version: { type: 'published' } } }]);

	const [epsilon] = await read({
		fields: ['title', 'author.name', 'author.directus_version.type'],
		filter: { title: { _eq: 'Epsilon' } },
	});

	expect(epsilon).toEqual({ title: 'Epsilon', author: { name: 'Draft author', directus_version: { type: 'draft' } } });
});

test('reads the related items of versions', async () => {
	const note = await api.request(createItem(collections.notes, { text: 'Live note' }));

	const draft = await insertVersion(collections.posts, { title: 'With notes' });
	const draftNote = await insertVersion(collections.notes, { text: 'Draft note', version_ref_post_id: draft });
	await knex(LINK + collections.notes).insert({ id: note.id, version_ref_post_id: draft });

	const [item] = await read({
		fields: ['notes.text', 'notes.directus_version.type'],
		filter: { directus_version: { id: { _eq: draft } } },
	});

	expect(sortBy(item!['notes'], 'text')).toEqual([
		{ text: 'Draft note', directus_version: { type: 'draft' } },
		{ text: 'Live note', directus_version: { type: 'published' } },
	]);

	await knex(LINK + collections.notes)
		.where({ id: note.id })
		.delete();

	await knex(SHADOW + collections.notes)
		.where({ version_id: draftNote })
		.delete();

	await knex(SHADOW + collections.posts)
		.where({ version_id: draft })
		.delete();
});

test('reading an item with versions returns the live item or its archived version, never drafts', async () => {
	const { id } = await api.request(createItem(collections.posts, { title: 'Read one' }));
	const published = await insertVersion(collections.posts, { id, title: 'Read one', version_type: 'published' });
	await insertVersion(collections.posts, { id, title: 'Read one draft' });

	const query = { version: 'true', fields: ['title', 'directus_version.type'] } as any;

	expect(await api.request(readItem(collections.posts, id, query))).toEqual({
		title: 'Read one',
		directus_version: { type: 'published' },
	});

	await api.request(deleteItem(collections.posts, id));

	await knex(SHADOW + collections.posts)
		.where({ version_id: published })
		.update({ version_type: 'archived' });

	expect(await api.request(readItem(collections.posts, id, query))).toEqual({
		title: 'Read one',
		directus_version: { type: 'archived' },
	});

	// An item that only has drafts doesn't exist yet
	await insertVersion(collections.posts, { id: id + 1000, title: 'Only a draft' });

	await expect(api.request(readItem(collections.posts, id + 1000, query))).rejects.toMatchObject(
		directusError('FORBIDDEN'),
	);

	await knex(SHADOW + collections.posts)
		.whereIn('id', [id, id + 1000])
		.delete();
});
