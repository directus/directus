import { createDirectus, createItems, readItems, rest, staticToken } from '@directus/sdk';
import { port } from '@utils/constants.js';
import { useSnapshot } from '@utils/use-snapshot.js';
import { range } from 'lodash-es';
import { expect, test } from 'vitest';
import type { Schema } from './schema.d.ts';
import { snapshot } from './snapshot.js';

const api = createDirectus<Schema>(`http://localhost:${port}`).with(rest()).with(staticToken('admin'));
const { collections } = await useSnapshot<Schema>(api, snapshot);

// More keys than MS SQL Server (2100) or Oracle (1000) accept in one query
const COUNT = 2200;

test('reads nested relations for more parents than the database accepts keys in one query', async () => {
	const users = await api.request(
		createItems(
			collections.users,
			range(COUNT).map((i) => ({ name: `user-${i}` })),
		),
	);

	const articles = await api.request(
		createItems(
			collections.articles,
			users.map((user, i) => ({ title: `article-${i}`, author: user.id })),
		),
	);

	await api.request(
		createItems(
			collections.links,
			articles.map((article, i) => ({ link: `link-${i}`, article_id: article.id })),
		),
	);

	const result = await api.request(
		readItems(collections.articles, { fields: ['title', 'author.name', 'links.link'] as any, limit: -1 }),
	);

	expect(result.length).toBe(COUNT);

	for (const article of result as any[]) {
		const i = article.title.slice('article-'.length);

		expect(article).toEqual({ title: `article-${i}`, author: { name: `user-${i}` }, links: [{ link: `link-${i}` }] });
	}
}, 120_000);
