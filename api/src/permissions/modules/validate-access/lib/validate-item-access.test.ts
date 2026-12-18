import { CollectionInactiveError } from '@directus/errors';
import type { Accountability, Permission, PermissionsAction, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { cloneDeep } from 'lodash-es';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { rulesFrom, schema } from '../../../../test-utils/build-ast.js';
import { createReadDatabase } from '../../../../test-utils/read-database.js';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../../utils/create-error.js';
import type { Rules } from '../../fetch-rules/fetch-rules.js';
import { validateItemAccess, type ValidateItemAccessOptions } from './validate-item-access.js';

const current = vi.hoisted(() => ({ rules: null as Rules | null }));

vi.mock('../../fetch-rules/fetch-rules.js', () => ({ fetchRules: async () => current.rules }));

const accountability = { user: 'u1', role: 'r1', roles: ['r1'], admin: false, app: false, ip: null } as Accountability;

const published = { status: { _eq: 'published' } };

let db: Knex;

beforeAll(async () => {
	db = await createReadDatabase({
		articles: [
			{ id: 1, title: 'a', status: 'published', rating: 2 },
			{ id: 2, title: 'b', status: 'draft', rating: 5 },
		],
		users: [{ id: 1, name: 'n', password: 'secret' }],
	});
});

afterAll(async () => {
	await db.destroy();
});

function useRules(action: PermissionsAction, rows: Partial<Permission>[] | null) {
	current.rules = rows && {
		read: rulesFrom([{ collection: 'articles' }, { collection: 'users' }, { collection: 'comments' }]).read,
		create: new Map(),
		update: new Map(),
		delete: new Map(),
		share: new Map(),
		[action]: rulesFrom(rows).read,
	};
}

function check(
	options: Omit<ValidateItemAccessOptions, 'accountability' | 'action'> & { action?: PermissionsAction },
	rows: Partial<Permission>[] | null,
	context: { schema: SchemaOverview } = { schema },
) {
	const action = options.action ?? 'read';
	useRules(action, rows);

	return validateItemAccess({ accountability, ...options, action }, { knex: db, schema: context.schema });
}

describe('validateItemAccess', () => {
	test('should throw when the collection has no primary key', async () => {
		await expect(check({ collection: 'nope', primaryKeys: [1] }, [])).rejects.toThrowError('Cannot find primary key');
	});

	test('should deny a collection read without keys', async () => {
		await expect(check({ collection: 'articles' }, [{ collection: 'articles' }])).resolves.toEqual({
			accessAllowed: false,
		});
	});

	test('should read one item of a singleton without keys', async () => {
		const singletonSchema = cloneDeep(schema);
		singletonSchema.collections['articles']!.singleton = true;

		await expect(
			check({ collection: 'articles' }, [{ collection: 'articles' }], { schema: singletonSchema }),
		).resolves.toEqual({ accessAllowed: true });
	});

	test('should allow items the rules let through, and only those', async () => {
		const rows = [{ collection: 'articles', permissions: published }];

		await expect(check({ collection: 'articles', primaryKeys: [1] }, rows)).resolves.toEqual({ accessAllowed: true });
		await expect(check({ collection: 'articles', primaryKeys: [2] }, rows)).resolves.toEqual({ accessAllowed: false });

		await expect(check({ collection: 'articles', primaryKeys: [1, 3] }, null)).resolves.toEqual({
			accessAllowed: false,
		});
	});

	test('should dedupe the keys before counting the items', async () => {
		await expect(check({ collection: 'articles', primaryKeys: [1, 1] }, [{ collection: 'articles' }])).resolves.toEqual(
			{ accessAllowed: true },
		);
	});

	test("should check the action's rules, not read's", async () => {
		const rows = [{ collection: 'articles', action: 'update' as const, permissions: published }];

		await expect(check({ collection: 'articles', action: 'update', primaryKeys: [2] }, rows)).resolves.toEqual({
			accessAllowed: false,
		});
	});

	test('should deny a field the item rule hides on that item', async () => {
		const rows = [
			{ collection: 'articles', permissions: published, fields: ['title'] },
			{ collection: 'articles', permissions: {}, fields: ['id', 'status'] },
		];

		const fields = ['title', 'status'];

		await expect(check({ collection: 'articles', primaryKeys: [1], fields }, rows)).resolves.toEqual({
			accessAllowed: true,
		});

		await expect(check({ collection: 'articles', primaryKeys: [1, 2], fields }, rows)).resolves.toEqual({
			accessAllowed: false,
		});
	});

	test('should read concealed and cast-boolean fields as flags', async () => {
		await expect(
			check({ collection: 'users', primaryKeys: [1], fields: ['password'] }, [{ collection: 'users' }]),
		).resolves.toEqual({ accessAllowed: true });

		const booleanSchema = cloneDeep(schema);
		booleanSchema.collections['articles']!.fields['rating']!.special = ['cast-boolean'];

		await expect(
			check({ collection: 'articles', primaryKeys: [1], fields: ['rating'] }, [{ collection: 'articles' }], {
				schema: booleanSchema,
			}),
		).resolves.toEqual({ accessAllowed: true });
	});

	test('should take an o2m field as a plain field, without rules on its collection', async () => {
		const rows = [{ collection: 'articles', action: 'update' as const, fields: ['comments'] }];

		await expect(
			check({ collection: 'articles', action: 'update', primaryKeys: [1], fields: ['comments'] }, rows),
		).resolves.toEqual({ accessAllowed: true });
	});

	test('should refuse fields that are forbidden or unknown, and a collection without rules', async () => {
		await expect(
			check({ collection: 'articles', primaryKeys: [1], fields: ['title', 'body'] }, [
				{ collection: 'articles', fields: ['id'] },
			]),
		).rejects.toThrow(createFieldsForbiddenError('', 'articles', ['title', 'body']));

		await expect(check({ collection: 'articles', primaryKeys: [1], fields: ['nope'] }, null)).rejects.toThrow(
			createFieldsForbiddenError('', 'articles', ['nope']),
		);

		await expect(check({ collection: 'articles', primaryKeys: [1] }, [{ collection: 'users' }])).rejects.toThrow(
			createCollectionForbiddenError('', 'articles'),
		);

		await expect(check({ collection: 'archive', primaryKeys: [1] }, [{ collection: 'archive' }])).rejects.toThrow(
			CollectionInactiveError,
		);
	});

	describe('returnAllowedRootFields', () => {
		test('should return the allowed fields without item rules', async () => {
			const rows = [
				{ collection: 'articles', fields: ['title', 'status'] },
				{ collection: 'articles', fields: ['status', 'id'] },
			];

			await expect(
				check({ collection: 'articles', primaryKeys: [1, 2], returnAllowedRootFields: true }, rows),
			).resolves.toEqual({ accessAllowed: true, allowedRootFields: ['title', 'status', 'id'] });
		});

		test('should leave out allowed fields that are not in the schema', async () => {
			const rows = [{ collection: 'articles', fields: ['title', 'gone', 'id'] }];

			await expect(
				check({ collection: 'articles', primaryKeys: [1], returnAllowedRootFields: true }, rows),
			).resolves.toEqual({ accessAllowed: true, allowedRootFields: ['title', 'id'] });
		});

		test('should return every field of the collection for *', async () => {
			await expect(
				check({ collection: 'articles', primaryKeys: [1], returnAllowedRootFields: true }, [
					{ collection: 'articles' },
				]),
			).resolves.toEqual({
				accessAllowed: true,
				allowedRootFields: Object.keys(schema.collections['articles']!.fields),
			});
		});

		test('should return the fields every item allows under item rules', async () => {
			const rows = [
				{ collection: 'articles', permissions: published, fields: ['title', 'status'] },
				{ collection: 'articles', permissions: { rating: { _gt: 0 } }, fields: ['id'] },
			];

			await expect(
				check({ collection: 'articles', primaryKeys: [1], returnAllowedRootFields: true }, rows),
			).resolves.toEqual({ accessAllowed: true, allowedRootFields: ['title', 'status', 'id'] });

			await expect(
				check({ collection: 'articles', primaryKeys: [1, 2], returnAllowedRootFields: true }, rows),
			).resolves.toEqual({ accessAllowed: true, allowedRootFields: ['id'] });
		});

		test('should return no fields when an item is out of reach', async () => {
			await expect(
				check({ collection: 'articles', primaryKeys: [2], returnAllowedRootFields: true }, [
					{ collection: 'articles', permissions: published },
				]),
			).resolves.toEqual({ accessAllowed: false, allowedRootFields: [] });
		});
	});
});
