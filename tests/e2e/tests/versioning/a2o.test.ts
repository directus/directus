import { randomUUID } from 'node:crypto';
import {
	createDirectus,
	createItem,
	createPolicy,
	createUser,
	readItems,
	rest,
	staticToken,
	updatePolicy,
} from '@directus/sdk';
import { port } from '@utils/constants.js';
import { useSnapshot } from '@utils/use-snapshot.js';
import { sortBy } from 'lodash-es';
import { afterAll, describe, expect, test } from 'vitest';
import type { Schema } from './schema.d.ts';
import { snapshot } from './snapshot.js';
import { insertVersion, knex, LINK, SHADOW } from './versions.js';

const api = createDirectus<Schema>(`http://localhost:${port}`).with(rest()).with(staticToken('admin'));
const { collections } = await useSnapshot<Schema>(api, snapshot);

afterAll(async () => {
	await knex.destroy();
});

// Versions can't be written through the API yet, so they are inserted into the shadow tables directly

// `text` is versioned, `images` isn't
const liveText = await api.request(createItem(collections.text, { content: 'Live text' }));

const publishedText = await insertVersion(collections.text, {
	id: liveText.id,
	content: 'Live text',
	version_type: 'published',
});

const draftText = await insertVersion(collections.text, { content: 'Draft text' });
const image = await api.request(createItem(collections.images, { url: 'live.png' }));

const text = { collection: collections.text };
const images = { collection: collections.images };

// posts.attachment is an a2o field to `text` and `images`
await api.request(createItem(collections.posts, { title: 'live to text', ...text, attachment: String(liveText.id) }));
await api.request(createItem(collections.posts, { title: 'live to image', ...images, attachment: String(image.id) }));
await insertVersion(collections.posts, { title: 'draft to live text', ...text, attachment: String(liveText.id) });
await insertVersion(collections.posts, { title: 'draft to draft text', ...text, version_ref_attachment: draftText });

await insertVersion(collections.posts, {
	title: 'draft to published text',
	...text,
	version_ref_attachment: publishedText,
});

// A reference left over from another collection is only followed for the collection it's scoped to
await insertVersion(collections.posts, {
	title: 'draft to image',
	...images,
	attachment: String(image.id),
	version_ref_attachment: draftText,
});

// A live post with a live block, and a draft of it that keeps that block and adds a block with a draft text
const post = await api.request(createItem(collections.posts, { title: 'with blocks' }));

const liveBlock = await api.request(
	createItem(collections.posts_blocks, { posts_id: post.id, ...text, item: String(liveText.id) }),
);

const draftPost = await insertVersion(collections.posts, { id: post.id, title: 'with blocks draft' });

await knex(LINK + collections.posts_blocks).insert({ id: liveBlock.id, version_ref_posts_id: draftPost });

await insertVersion(collections.posts_blocks, {
	...text,
	version_ref_posts_id: draftPost,
	version_ref_item: draftText,
});

// A user whose permissions the permission tests set
const token = randomUUID();

const user = await api.request(
	createUser({
		first_name: 'Test',
		last_name: 'Versioning a2o',
		email: `${token}@versioning.com`,
		password: 'password',
		token,
	}),
);

const policy = await api.request(
	createPolicy({
		admin_access: false,
		app_access: false,
		name: 'Versioning a2o Test Policy',
		users: [{ user: user.id }],
		permissions: [],
	}),
);

const userApi = createDirectus<Schema>(`http://localhost:${port}`).with(rest()).with(staticToken(token));

const permission = (collection: string) => ({
	collection,
	action: 'read',
	fields: ['*'],
	permissions: {},
	validation: {},
	presets: {},
});

const attachmentPosts = [
	'live to text',
	'live to image',
	'draft to live text',
	'draft to draft text',
	'draft to published text',
	'draft to image',
];

const readPosts = (query: Record<string, unknown>) =>
	api.request(
		readItems(collections.posts, {
			version: 'true',
			limit: -1,
			...query,
			filter: { _and: [{ title: { _in: attachmentPosts } }, query['filter'] ?? {}] },
		} as any),
	);

const titles = async (filter: Record<string, unknown>) =>
	(await readPosts({ fields: ['title'], filter })).map((item: any) => item.title).sort();

describe('a2o field', () => {
	test('reads the live item or the referenced version of the related collection', async () => {
		const items = await readPosts({
			fields: [
				'title',
				`attachment:${collections.text}.content`,
				`attachment:${collections.text}.directus_version.type`,
				`attachment:${collections.images}.url`,
			],
		});

		const published = { content: 'Live text', directus_version: { type: 'published' } };

		expect(sortBy(items, 'title')).toEqual([
			{ title: 'draft to draft text', attachment: { content: 'Draft text', directus_version: { type: 'draft' } } },
			{ title: 'draft to image', attachment: { url: 'live.png' } },
			{ title: 'draft to live text', attachment: published },
			// A reference to the published version resolves to the live item
			{ title: 'draft to published text', attachment: published },
			{ title: 'live to image', attachment: { url: 'live.png' } },
			{ title: 'live to text', attachment: published },
		]);
	});

	test('filters on the live item or the referenced version of a versioned collection', async () => {
		expect(await titles({ [`attachment:${collections.text}`]: { content: { _eq: 'Draft text' } } })).toEqual([
			'draft to draft text',
		]);

		expect(await titles({ [`attachment:${collections.text}`]: { content: { _eq: 'Live text' } } })).toEqual([
			'draft to live text',
			'draft to published text',
			'live to text',
		]);
	});

	test('filters on the version system fields of the live item or the referenced version', async () => {
		expect(
			await titles({ [`attachment:${collections.text}`]: { directus_version: { type: { _eq: 'draft' } } } }),
		).toEqual(['draft to draft text']);

		expect(
			await titles({ [`attachment:${collections.text}`]: { directus_version: { type: { _eq: 'published' } } } }),
		).toEqual(['draft to live text', 'draft to published text', 'live to text']);

		expect(
			await titles({ [`attachment:${collections.text}`]: { directus_version: { id: { _eq: draftText } } } }),
		).toEqual(['draft to draft text']);
	});

	test('filters on the live item of a collection that is not versioned', async () => {
		expect(await titles({ [`attachment:${collections.images}`]: { url: { _eq: 'live.png' } } })).toEqual([
			'draft to image',
			'live to image',
		]);

		expect(
			await titles({ [`attachment:${collections.images}`]: { directus_version: { type: { _eq: 'draft' } } } }),
		).toEqual([]);
	});

	test('combines filters on different related collections', async () => {
		expect(
			await titles({
				_or: [
					{ [`attachment:${collections.text}`]: { content: { _eq: 'Draft text' } } },
					{ [`attachment:${collections.images}`]: { url: { _eq: 'live.png' } } },
				],
			}),
		).toEqual(['draft to draft text', 'draft to image', 'live to image']);
	});
});

describe('m2a field', () => {
	const blocksOf = async (filter: Record<string, unknown>) => {
		const [item] = await api.request(
			readItems(collections.posts, {
				version: 'true',
				fields: [`blocks.item:${collections.text}.content`, 'blocks.directus_version.type'],
				filter,
			} as any),
		);

		return sortBy((item as any).blocks, 'item.content');
	};

	test('reads the blocks of the live item', async () => {
		expect(await blocksOf({ id: { _eq: post.id }, directus_version: { type: { _eq: 'published' } } })).toEqual([
			{ item: { content: 'Live text' }, directus_version: { type: 'published' } },
		]);
	});

	test('reads the linked live blocks and the block versions of a version', async () => {
		expect(await blocksOf({ directus_version: { id: { _eq: draftPost } } })).toEqual([
			{ item: { content: 'Draft text' }, directus_version: { type: 'draft' } },
			{ item: { content: 'Live text' }, directus_version: { type: 'published' } },
		]);
	});

	test('filters junction rows on the live item or the referenced version', async () => {
		const read = (filter: Record<string, unknown>) =>
			api.request(
				readItems(collections.posts_blocks, {
					version: 'true',
					fields: [`item:${collections.text}.content`, 'directus_version.type'],
					filter,
				} as any),
			);

		expect(await read({ [`item:${collections.text}`]: { content: { _eq: 'Draft text' } } })).toEqual([
			{ item: { content: 'Draft text' }, directus_version: { type: 'draft' } },
		]);

		expect(await read({ [`item:${collections.text}`]: { content: { _eq: 'Live text' } } })).toEqual([
			{ item: { content: 'Live text' }, directus_version: { type: 'published' } },
		]);
	});

	test('o2m filters only follow the live junction rows', async () => {
		const read = (content: string) =>
			api.request(
				readItems(collections.posts, {
					version: 'true',
					fields: ['title'],
					filter: { blocks: { _some: { [`item:${collections.text}`]: { content: { _eq: content } } } } },
				} as any),
			);

		expect(await read('Live text')).toEqual([{ title: 'with blocks' }]);
		expect(await read('Draft text')).toEqual([]);
	});
});

describe('permissions', () => {
	const filterText = async (content: string) =>
		(
			await userApi.request(
				readItems(collections.posts, {
					version: 'true',
					fields: ['title'],
					filter: { [`attachment:${collections.text}`]: { content: { _eq: content } } },
				} as any),
			)
		)
			.map((item: any) => item.title)
			.sort();

	async function setTextPermissions(...textCollections: string[]) {
		await api.request(
			updatePolicy(policy.id, {
				permissions: [
					permission(collections.posts),
					permission(SHADOW + collections.posts),
					...textCollections.map((collection) => permission(collection)),
				] as any,
			}),
		);
	}

	test('filtering through a version reference only matches the referenced rows the user can read the field on', async () => {
		// Live items and published versions are read with the permissions of the live collection
		await setTextPermissions(collections.text);

		expect(await filterText('Draft text')).toEqual([]);
		expect(await filterText('Live text')).toEqual(['draft to live text', 'draft to published text', 'live to text']);

		// Other versions with the ones of the shadow table
		await setTextPermissions(SHADOW + collections.text);

		expect(await filterText('Draft text')).toEqual(['draft to draft text']);
		expect(await filterText('Live text')).toEqual([]);

		await setTextPermissions(collections.text, SHADOW + collections.text);

		expect(await filterText('Draft text')).toEqual(['draft to draft text']);
	});
});
