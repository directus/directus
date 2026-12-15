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
import { afterAll, expect, test } from 'vitest';
import type { Schema } from './schema.d.ts';
import { snapshot } from './snapshot.js';
import { insertVersion, knex, SHADOW } from './versions.js';

const api = createDirectus<Schema>(`http://localhost:${port}`).with(rest()).with(staticToken('admin'));
const { collections } = await useSnapshot<Schema>(api, snapshot);

afterAll(async () => {
	await knex.destroy();
});

const token = randomUUID();

const user = await api.request(
	createUser({
		first_name: 'Test',
		last_name: 'Versioning',
		email: `${token}@versioning.com`,
		password: 'password',
		token,
	}),
);

const policy = await api.request(
	createPolicy({
		admin_access: false,
		app_access: false,
		name: 'Versioning Test Policy',
		users: [{ user: user.id }],
		permissions: [],
	}),
);

const userApi = createDirectus<Schema>(`http://localhost:${port}`).with(rest()).with(staticToken(token));

const shadowPosts = SHADOW + collections.posts;

function permission(collection: string, options: Record<string, unknown> = {}) {
	return { collection, action: 'read', fields: ['*'], permissions: {}, validation: {}, presets: {}, ...options };
}

async function setPermissions(...list: Record<string, unknown>[]) {
	await api.request(updatePolicy(policy.id, { permissions: list as any }));
}

test('reading versions with read permissions on only one of the live and shadow collection returns only its rows', async () => {
	await api.request(createItem(collections.posts, { title: 'One side live' }));
	await insertVersion(collections.posts, { title: 'One side draft' });

	const titles = async () =>
		(
			await userApi.request(
				readItems(collections.posts, {
					version: 'true',
					fields: ['title'],
					filter: { title: { _starts_with: 'One side' } },
					limit: -1,
				} as any),
			)
		).map((item: any) => item.title);

	await setPermissions(permission(collections.posts));
	expect(await titles()).toEqual(['One side live']);

	await setPermissions(permission(shadowPosts));
	expect(await titles()).toEqual(['One side draft']);
});

test('reading versions applies the item permissions of the live collection to live items and of the shadow collection to versions', async () => {
	await api.request(createItem(collections.posts, { title: 'Hidden live' }));
	await api.request(createItem(collections.posts, { title: 'Visible live' }));
	await insertVersion(collections.posts, { title: 'Hidden draft' });
	await insertVersion(collections.posts, { title: 'Visible draft' });

	await setPermissions(
		permission(collections.posts, { permissions: { title: { _ncontains: 'Hidden live' } } }),
		permission(shadowPosts, { permissions: { title: { _ncontains: 'Hidden draft' } } }),
	);

	const titles = (
		await userApi.request(readItems(collections.posts, { version: 'true', fields: ['title'], limit: -1 } as any))
	).map((item: any) => item.title);

	expect(titles).toEqual(expect.arrayContaining(['Visible live', 'Visible draft']));
	expect(titles).not.toContain('Hidden live');
	expect(titles).not.toContain('Hidden draft');
});

test('reading and searching versions applies item permissions on fields that are not requested', async () => {
	await api.request(createItem(collections.posts, { title: 'Searchable live', views: 10 }));
	await api.request(createItem(collections.posts, { title: 'Searchable hidden live', views: 500 }));
	await insertVersion(collections.posts, { title: 'Searchable draft', views: 5 });
	await insertVersion(collections.posts, { title: 'Searchable hidden draft', views: 0 });

	// The rules read `views`, which isn't requested
	await setPermissions(
		permission(collections.posts, { fields: ['id', 'title'], permissions: { views: { _lt: 100 } } }),
		permission(shadowPosts, { fields: ['id', 'title'], permissions: { views: { _gt: 0 } } }),
	);

	const titles = async (query: Record<string, unknown>) =>
		(
			await userApi.request(
				readItems(collections.posts, { version: 'true', fields: ['title'], limit: -1, ...query } as any),
			)
		)
			.map((item: any) => item.title)
			.sort();

	expect(await titles({ search: 'Searchable' })).toEqual(['Searchable draft', 'Searchable live']);

	expect(await titles({ filter: { title: { _starts_with: 'Searchable' } } })).toEqual([
		'Searchable draft',
		'Searchable live',
	]);
});
