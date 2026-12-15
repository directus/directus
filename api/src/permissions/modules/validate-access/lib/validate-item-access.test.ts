import { SchemaBuilder } from '@directus/schema-builder';
import type { Accountability } from '@directus/types';
import type { Permission } from '@directus/types';
import { beforeEach, expect, test, vi } from 'vitest';
import { toRule } from '../../../../__utils__/access.js';
import { fetchPermittedAstRootFields } from '../../../../database/run-ast/modules/fetch-permitted-ast-root-fields.js';
import { fetchRules } from '../../../lib/fetch-rules.js';
import type { Access, Context } from '../../../types.js';
import { injectCases } from '../../validate-ast/lib/inject-cases.js';
import { validateAst } from '../../validate-ast/validate-ast.js';
import { validateItemAccess } from './validate-item-access.js';

vi.mock('../../../../database/run-ast/modules/fetch-permitted-ast-root-fields.js');
vi.mock('../../../../database/run-ast/run-ast.js');
vi.mock('../../validate-ast/validate-ast.js');
vi.mock('../../../lib/fetch-rules.js');
vi.mock('../../validate-ast/lib/inject-cases.js');

/** Access with the read rules of the permissions on the collection */
function toAccess(collection: string, permissions: Pick<Permission, 'fields' | 'permissions'>[]): Access {
	const rules = permissions.map(({ fields, permissions }) => toRule({ collection, permissions, fields: fields ?? [] }));

	return { read: new Map([[collection, rules]]) };
}

beforeEach(() => {
	vi.clearAllMocks();

	vi.mocked(fetchRules).mockResolvedValue(null);
});

test('Throws error when primary key does not exist in given collection', async () => {
	const schema = new SchemaBuilder().build();
	const acc = {} as unknown as Accountability;

	await expect(
		validateItemAccess({ accountability: acc, action: 'read', collection: 'collection-a', primaryKeys: [1] }, {
			schema,
		} as Context),
	).rejects.toThrowError('Cannot find primary key');
});

test('Returns no access allowed when primary keys are missing for non-singleton collection', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
		})
		.build();

	const acc = {} as unknown as Accountability;

	await expect(
		validateItemAccess({ accountability: acc, action: 'read', collection: 'collection-a' }, {
			schema,
		} as Context),
	).resolves.toEqual({ accessAllowed: false });
});

test('Does not throw error when primary keys are missing for singleton collection', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-singleton', (c) => {
			c.field('id').id();
		})
		.options({ singleton: true })
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([{ id: 1 }]);

	await expect(
		validateItemAccess({ accountability: acc, action: 'read', collection: 'collection-singleton' }, {
			schema,
		} as Context),
	).resolves.toEqual({ accessAllowed: true });
});

test('Queries singleton with limit 1 and no PK filter when primary keys are missing', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-singleton', (c) => {
			c.field('id').id();
		})
		.options({ singleton: true })
		.build();

	schema.collections['collection-singleton']!.singleton = true;

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([{ id: 1 }]);

	await validateItemAccess({ accountability: acc, action: 'read', collection: 'collection-singleton' }, {
		schema,
	} as Context);

	expect(validateAst).toHaveBeenCalledWith(
		expect.objectContaining({
			query: expect.objectContaining({ limit: 1 }),
		}),
		{ action: 'read' },
		expect.anything(),
	);

	expect(fetchPermittedAstRootFields).toHaveBeenCalledWith(
		expect.objectContaining({
			query: expect.not.objectContaining({
				filter: expect.anything(),
			}),
		}),
		expect.anything(),
	);
});

test('Queries the database', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([]);

	await expect(
		validateItemAccess({ accountability: acc, action: 'read', collection: 'collection-a', primaryKeys: [1] }, {
			schema,
		} as Context),
	).resolves.toEqual({ accessAllowed: false });

	expect(fetchRules).toHaveBeenCalledWith(
		{ accountability: acc, action: 'read', resolveDynamicVariables: true },
		{ schema },
	);

	expect(validateAst).toHaveBeenCalledWith(
		{
			type: 'root',
			name: 'collection-a',
			query: expect.objectContaining({ limit: 1 }),
			children: [],
			cases: [],
			versioned: false,
		},
		{ action: 'read' },
		{ schema, access: null },
	);

	expect(fetchPermittedAstRootFields).toHaveBeenCalledWith(
		{
			type: 'root',
			name: 'collection-a',
			children: [],
			cases: [],
			versioned: false,
			query: {
				filter: {
					'field-a': {
						_in: [1],
					},
				},
				limit: 1,
			},
		},
		{ schema, knex: undefined, rules: null },
	);
});

test('Runs the AST with the rules of every collection for the action', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
		})
		.build();

	const access: Access<'update'> = {
		read: new Map(),
		update: new Map([
			[
				'collection-a',
				[
					toRule({
						collection: 'collection-a',
						action: 'update',
						permissions: { tags: { _some: { id: { _eq: 1 } } } },
						fields: ['*'],
					}),
				],
			],
			['tags', [toRule({ collection: 'tags', action: 'update', permissions: { id: { _eq: 1 } }, fields: ['id'] })]],
		]),
	};

	vi.mocked(fetchRules).mockResolvedValue(access);
	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([{}]);

	await validateItemAccess(
		{ accountability: {} as Accountability, action: 'update', collection: 'collection-a', primaryKeys: [1] },
		{ schema } as Context,
	);

	expect(fetchPermittedAstRootFields).toHaveBeenCalledWith(expect.anything(), {
		schema,
		knex: undefined,
		rules: access.update,
	});
});

test('Returns false if no items are returned', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([]);

	await expect(
		validateItemAccess({ accountability: acc, action: 'read', collection: 'collection-a', primaryKeys: [1] }, {
			schema,
		} as Context),
	).resolves.toEqual({ accessAllowed: false });
});

test('Returns false with empty allowedRootFields if no items are returned and returnAllowedRootFields is true', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchRules).mockResolvedValue(
		toAccess('collection-a', [{ fields: ['field-a'], permissions: null } as unknown as Permission]),
	);

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([]);

	const result = await validateItemAccess(
		{
			accountability: acc,
			action: 'read',
			collection: 'collection-a',
			primaryKeys: [1],
			returnAllowedRootFields: true,
		},
		{ schema } as Context,
	);

	expect(result).toEqual({ accessAllowed: false, allowedRootFields: [] });
});

test('Returns true if the number of returned items matches the number of requested primary keys', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([{}, {}]);

	await expect(
		validateItemAccess({ accountability: acc, action: 'read', collection: 'collection-a', primaryKeys: [1, 2] }, {
			schema,
		} as Context),
	).resolves.toEqual({ accessAllowed: true });
});

test('Returns true if the number of returned items matches the number of requested primary keys and the user has access to the fields', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([{ field_a: 1 }, { field_a: 1 }]);

	await expect(
		validateItemAccess(
			{ accountability: acc, action: 'read', collection: 'collection-a', primaryKeys: [1, 2], fields: ['field_a'] },
			{
				schema,
			} as Context,
		),
	).resolves.toEqual({ accessAllowed: true });
});

test('Returns false if the number of returned items matches the number of requested primary keys and the user does not have access to the fields', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([{ field_a: null }, { field_a: 1 }]);

	await expect(
		validateItemAccess(
			{ accountability: acc, action: 'read', collection: 'collection-a', primaryKeys: [1, 2], fields: ['field_a'] },
			{
				schema,
			} as Context,
		),
	).resolves.toEqual({ accessAllowed: false });
});

test('Deduplicates primary keys before comparing against the returned item count', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([{}]);

	await expect(
		validateItemAccess({ accountability: acc, action: 'update', collection: 'collection-a', primaryKeys: [1, 1] }, {
			schema,
		} as Context),
	).resolves.toEqual({ accessAllowed: true });

	expect(fetchPermittedAstRootFields).toHaveBeenCalledWith(
		expect.objectContaining({
			query: expect.objectContaining({
				filter: {
					'field-a': {
						_in: [1],
					},
				},
				limit: 1,
			}),
		}),
		expect.anything(),
	);
});

test('Returns allowed root fields when returnAllowedRootFields is true', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
			c.field('field-b').string();
			c.field('field-c').string();
			c.field('field-d').string();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchRules).mockResolvedValue(
		toAccess('collection-a', [
			{
				fields: ['field-a', 'field-b', 'field-d'],
				permissions: { _and: [{ id: { _eq: 1 } }] },
			} as unknown as Permission,
			{
				fields: ['field-c'],
				permissions: { _and: [{ id: { _eq: 2 } }] },
			} as unknown as Permission,
		]),
	);

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([
		{ 'field-a': 1, 'field-b': 1, 'field-c': null, 'field-d': 1 },
	]);

	const result = await validateItemAccess(
		{
			accountability: acc,
			action: 'read',
			collection: 'collection-a',
			primaryKeys: [1],
			returnAllowedRootFields: true,
		},
		{
			schema,
		} as Context,
	);

	expect(result).toEqual({
		accessAllowed: true,
		allowedRootFields: ['field-a', 'field-b', 'field-d'],
	});
});

test('Injects all collection fields when returnAllowedRootFields is true', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
			c.field('field-b').string();
			c.field('field-c').string();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchRules).mockResolvedValue(
		toAccess('collection-a', [
			{
				fields: ['field-a', 'field-b'],
				permissions: { _and: [{ id: { _eq: 1 } }] },
			} as unknown as Permission,
			{
				fields: ['field-c'],
				permissions: { _and: [{ id: { _eq: 2 } }] },
			} as unknown as Permission,
		]),
	);

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([{ 'field-a': 1, 'field-b': 1, 'field-c': null }]);

	await validateItemAccess(
		{
			accountability: acc,
			action: 'read',
			collection: 'collection-a',
			primaryKeys: [1],
			returnAllowedRootFields: true,
		},
		{
			schema,
		} as Context,
	);

	expect(validateAst).toHaveBeenCalled();

	expect(fetchPermittedAstRootFields).toHaveBeenCalledWith(
		expect.objectContaining({
			children: expect.arrayContaining([
				expect.objectContaining({ fieldKey: 'field-a' }),
				expect.objectContaining({ fieldKey: 'field-b' }),
				expect.objectContaining({ fieldKey: 'field-c' }),
			]),
		}),
		expect.anything(),
	);
});

test('Injects all collection fields when both returnAllowedRootFields and fields are provided', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
			c.field('field-b').string();
			c.field('field-c').string();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchRules).mockResolvedValue(
		toAccess('collection-a', [
			{
				fields: ['field-a', 'field-b'],
				permissions: { _and: [{ id: { _eq: 1 } }] },
			} as unknown as Permission,
			{
				fields: ['field-c'],
				permissions: { _and: [{ id: { _eq: 2 } }] },
			} as unknown as Permission,
		]),
	);

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([{ 'field-a': 1, 'field-b': 1, 'field-c': null }]);

	await validateItemAccess(
		{
			accountability: acc,
			action: 'read',
			collection: 'collection-a',
			primaryKeys: [1],
			fields: ['field-b', 'field-c'],
			returnAllowedRootFields: true,
		},
		{
			schema,
		} as Context,
	);

	expect(validateAst).toHaveBeenCalledWith(
		expect.objectContaining({
			children: expect.arrayContaining([
				expect.objectContaining({ fieldKey: 'field-b' }),
				expect.objectContaining({ fieldKey: 'field-c' }),
			]),
		}),
		{ action: 'read' },
		expect.anything(),
	);

	expect(fetchPermittedAstRootFields).toHaveBeenCalledWith(
		expect.objectContaining({
			children: expect.arrayContaining([
				expect.objectContaining({ fieldKey: 'field-a' }),
				expect.objectContaining({ fieldKey: 'field-b' }),
				expect.objectContaining({ fieldKey: 'field-c' }),
			]),
		}),
		expect.anything(),
	);
});

test('Returns intersection of allowed fields across multiple items', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
			c.field('field-b').string();
			c.field('field-c').string();
			c.field('field-d').string();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchRules).mockResolvedValue(
		toAccess('collection-a', [
			{
				fields: ['field-a', 'field-b', 'field-d'],
				permissions: { _and: [{ id: { _eq: 1 } }] },
			} as unknown as Permission,
			{
				fields: ['field-a', 'field-c', 'field-d'],
				permissions: { _and: [{ id: { _eq: 2 } }] },
			} as unknown as Permission,
		]),
	);

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([
		{ 'field-a': 1, 'field-b': 1, 'field-c': null, 'field-d': 1 },
		{ 'field-a': 1, 'field-b': null, 'field-c': 1, 'field-d': 1 },
	]);

	const result = await validateItemAccess(
		{
			accountability: acc,
			action: 'read',
			collection: 'collection-a',
			primaryKeys: [1, 2],
			returnAllowedRootFields: true,
		},
		{
			schema,
		} as Context,
	);

	expect(result).toEqual({
		accessAllowed: true,
		allowedRootFields: ['field-a', 'field-d'],
	});
});

test('Merges fields from multiple permissions when returnAllowedRootFields is true with item rules', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
			c.field('field-b').string();
			c.field('field-c').string();
			c.field('field-d').string();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchRules).mockResolvedValue(
		toAccess('collection-a', [
			{ fields: ['field-a', 'field-b'], permissions: { status: { _eq: 'active' } } } as unknown as Permission,
			{ fields: ['field-c', 'field-d'], permissions: { status: { _eq: 'active' } } } as unknown as Permission,
		]),
	);

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([
		{ 'field-a': 1, 'field-b': 1, 'field-c': 1, 'field-d': 1 },
	]);

	await validateItemAccess(
		{
			accountability: acc,
			action: 'read',
			collection: 'collection-a',
			primaryKeys: [1],
			returnAllowedRootFields: true,
		},
		{
			schema,
		} as Context,
	);

	expect(fetchPermittedAstRootFields).toHaveBeenCalledWith(
		expect.objectContaining({
			children: expect.arrayContaining([
				expect.objectContaining({ fieldKey: 'field-a' }),
				expect.objectContaining({ fieldKey: 'field-b' }),
				expect.objectContaining({ fieldKey: 'field-c' }),
				expect.objectContaining({ fieldKey: 'field-d' }),
			]),
		}),
		expect.anything(),
	);
});

test('Merges fields from multiple permissions and returns directly when no item rules', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
			c.field('field-b').string();
			c.field('field-c').string();
			c.field('field-d').string();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchRules).mockResolvedValue(
		toAccess('collection-a', [
			{ fields: ['field-a', 'field-b'], permissions: null } as unknown as Permission,
			{ fields: ['field-c', 'field-d'], permissions: null } as unknown as Permission,
		]),
	);

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([{}]);

	const result = await validateItemAccess(
		{
			accountability: acc,
			action: 'read',
			collection: 'collection-a',
			primaryKeys: [1],
			returnAllowedRootFields: true,
		},
		{
			schema,
		} as Context,
	);

	expect(injectCases).not.toHaveBeenCalled();

	expect(fetchPermittedAstRootFields).toHaveBeenCalledWith(
		expect.objectContaining({
			children: [],
		}),
		expect.anything(),
	);

	expect(result).toEqual({
		accessAllowed: true,
		allowedRootFields: ['field-a', 'field-b', 'field-c', 'field-d'],
	});
});

test('Includes all schema fields when permission has wildcard (*) with item rules', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
			c.field('field-b').string();
			c.field('field-c').string();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchRules).mockResolvedValue(
		toAccess('collection-a', [
			{ fields: ['*'], permissions: { status: { _eq: 'published' } } } as unknown as Permission,
		]),
	);

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([{ 'field-a': 1, 'field-b': 1, 'field-c': 1 }]);

	await validateItemAccess(
		{
			accountability: acc,
			action: 'read',
			collection: 'collection-a',
			primaryKeys: [1],
			returnAllowedRootFields: true,
		},
		{
			schema,
		} as Context,
	);

	expect(fetchPermittedAstRootFields).toHaveBeenCalledWith(
		expect.objectContaining({
			children: expect.arrayContaining([
				expect.objectContaining({ fieldKey: 'field-a' }),
				expect.objectContaining({ fieldKey: 'field-b' }),
				expect.objectContaining({ fieldKey: 'field-c' }),
			]),
		}),
		expect.anything(),
	);
});

test('Returns all schema fields directly when permission has wildcard (*) without item rules', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
			c.field('field-b').string();
			c.field('field-c').string();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchRules).mockResolvedValue(
		toAccess('collection-a', [{ fields: ['*'], permissions: null } as unknown as Permission]),
	);

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([{}]);

	const result = await validateItemAccess(
		{
			accountability: acc,
			action: 'read',
			collection: 'collection-a',
			primaryKeys: [1],
			returnAllowedRootFields: true,
		},
		{
			schema,
		} as Context,
	);

	expect(injectCases).not.toHaveBeenCalled();

	expect(fetchPermittedAstRootFields).toHaveBeenCalledWith(
		expect.objectContaining({
			children: [],
		}),
		expect.anything(),
	);

	expect(result).toEqual({
		accessAllowed: true,
		allowedRootFields: ['field-a', 'field-b', 'field-c'],
	});
});

test('Skips injectCases and returns permissionedFields directly when no item-level permission rules exist', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
			c.field('field-b').string();
			c.field('field-c').string();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchRules).mockResolvedValue(
		toAccess('collection-a', [
			{ fields: ['field-a', 'field-b'], permissions: null } as unknown as Permission,
			{ fields: ['field-c'], permissions: {} } as unknown as Permission,
		]),
	);

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([{}]);

	const result = await validateItemAccess(
		{
			accountability: acc,
			action: 'read',
			collection: 'collection-a',
			primaryKeys: [1],
			returnAllowedRootFields: true,
		},
		{
			schema,
		} as Context,
	);

	expect(injectCases).not.toHaveBeenCalled();

	expect(fetchPermittedAstRootFields).toHaveBeenCalledWith(
		expect.objectContaining({
			children: [],
		}),
		expect.anything(),
	);

	expect(result).toEqual({
		accessAllowed: true,
		allowedRootFields: ['field-a', 'field-b', 'field-c'],
	});
});

test('Keeps original fields children and returns permissionedFields directly when no item rules with options.fields', async () => {
	const schema = new SchemaBuilder()
		.collection('collection-a', (c) => {
			c.field('field-a').id();
			c.field('field-b').string();
			c.field('field-c').string();
		})
		.build();

	const acc = {} as unknown as Accountability;

	vi.mocked(fetchRules).mockResolvedValue(
		toAccess('collection-a', [
			{ fields: ['field-a', 'field-b', 'field-c'], permissions: null } as unknown as Permission,
		]),
	);

	vi.mocked(fetchPermittedAstRootFields).mockResolvedValue([{ 'field-b': 1 }]);

	const result = await validateItemAccess(
		{
			accountability: acc,
			action: 'read',
			collection: 'collection-a',
			primaryKeys: [1],
			fields: ['field-b'],
			returnAllowedRootFields: true,
		},
		{ schema } as Context,
	);

	expect(injectCases).not.toHaveBeenCalled();

	expect(fetchPermittedAstRootFields).toHaveBeenCalledWith(
		expect.objectContaining({
			children: [expect.objectContaining({ fieldKey: 'field-b' })],
		}),
		expect.anything(),
	);

	expect(result).toEqual({
		accessAllowed: true,
		allowedRootFields: ['field-a', 'field-b', 'field-c'],
	});
});
