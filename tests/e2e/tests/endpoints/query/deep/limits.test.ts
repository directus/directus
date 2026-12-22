import { createDirectus, createItem, createItems, graphql, readItems, rest, staticToken } from '@directus/sdk';
import { port } from '@utils/constants.js';
import { useSnapshot } from '@utils/use-snapshot.js';
import { expect, test } from 'vitest';
import type { Schema } from './schema.d.ts';
import { snapshot } from './snapshot.js';

const api = createDirectus<Schema>(`http://localhost:${port}`).with(rest()).with(graphql()).with(staticToken('admin'));
const { collections } = await useSnapshot<Schema>(api, snapshot);

const marker = 'o2m-limits';
const tag = { tags_id: { tag: `${marker}-tag` } };

const [ann, bob] = await api.request(createItems(collections.users, [{ name: 'ann' }, { name: 'bob' }]));

// `position` is the relation's sort field: e, d, c, b, a
const many = await api.request(
	createItem(collections.articles, {
		title: `${marker}-many`,
		author: ann!.id,
		tags: [tag],
		links: [
			{ link: 'a', rank: 3, position: 5 },
			{ link: 'b', rank: null, position: 4 },
			{ link: 'c', rank: 1, position: 3 },
			{ link: 'd', rank: 5, position: 2 },
			{ link: 'e', rank: null, position: 1 },
		],
	}),
);

await api.request(
	createItem(collections.articles, {
		title: `${marker}-ties`,
		author: ann!.id,
		tags: [tag],
		links: [
			{ link: 'f', rank: 2, position: 1 },
			{ link: 'g', rank: 2, position: 1 },
			{ link: 'h', rank: 2, position: 1 },
		],
	}),
);

await api.request(createItem(collections.articles, { title: `${marker}-none`, author: bob!.id }));

/** Reads the marker's articles, by title, with the given nested `links` arguments, over REST and GraphQL */
async function readLinks(deep: Record<string, unknown>, args: string) {
	const restResult = await api.request(
		readItems(collections.articles, {
			fields: ['title', { links: ['link'] }],
			filter: { title: { _starts_with: marker } },
			sort: ['title'],
			deep: { links: deep } as any,
		}),
	);

	const gql = (await api.query(`
		query {
			${collections.articles}(filter: { title: { _starts_with: "${marker}" } }, sort: ["title"]) {
				title
				links(${args}) { link }
			}
		}
	`)) as any;

	expect(gql[collections.articles]).toEqual(restResult);

	return Object.fromEntries(
		restResult.map((article) => [
			article.title!.slice(marker.length + 1),
			(article.links as { link: string }[]).map((link) => link.link),
		]),
	);
}

test('applies limit, offset and page together on each parent', async () => {
	const links = await readLinks(
		{ _sort: ['-link'], _limit: 2, _offset: 1, _page: 2 },
		'sort: ["-link"], limit: 2, offset: 1, page: 2',
	);

	expect(links).toEqual({ many: ['b', 'a'], none: [], ties: [] });
});

test('places nulls in a nested sort as a top level sort does, in both directions', async () => {
	for (const sort of [
		['rank', 'link'],
		['-rank', 'link'],
	]) {
		const links = await readLinks({ _sort: sort, _limit: 3 }, `sort: ${JSON.stringify(sort)}, limit: 3`);

		const expected = await api.request(
			readItems(collections.links, {
				fields: ['link'],
				filter: { article_id: { _eq: many.id } },
				sort: sort as any,
				limit: 3,
			}),
		);

		expect(links['many']).toEqual(expected.map((link) => link.link));
	}
});

test('breaks ties on the sort by the row key', async () => {
	const links = await readLinks({ _sort: ['rank'], _limit: 2 }, 'sort: ["rank"], limit: 2');

	expect(links['ties']).toEqual(['f', 'g']);
});

test("falls back to the relation's sort field", async () => {
	const links = await readLinks({ _limit: 2 }, 'limit: 2');

	expect(links).toEqual({ many: ['e', 'd'], none: [], ties: ['f', 'g'] });
});

test('returns every related item with a limit of -1', async () => {
	const links = await readLinks({ _sort: ['link'], _limit: -1 }, 'sort: ["link"], limit: -1');

	expect(links).toEqual({ many: ['a', 'b', 'c', 'd', 'e'], none: [], ties: ['f', 'g', 'h'] });
});

test('limits each parent after a to-many filter on the nested items', async () => {
	const filter = { tags: { tags_id: { tag: { _eq: `${marker}-tag` } } } };

	const restResult = await api.request(
		readItems(collections.users, {
			fields: ['name', { articles: ['title'] }],
			filter: { name: { _in: ['ann', 'bob'] } },
			sort: ['name'],
			deep: { articles: { _filter: filter, _sort: ['-title'], _limit: 1 } } as any,
		}),
	);

	expect(restResult).toEqual([
		{ name: 'ann', articles: [{ title: `${marker}-ties` }] },
		{ name: 'bob', articles: [] },
	]);

	const gql = (await api.query(`
		query {
			${collections.users}(filter: { name: { _in: ["ann", "bob"] } }, sort: ["name"]) {
				name
				articles(filter: { tags: { tags_id: { tag: { _eq: "${marker}-tag" } } } }, sort: ["-title"], limit: 1) { title }
			}
		}
	`)) as any;

	expect(gql[collections.users]).toEqual(restResult);
});
