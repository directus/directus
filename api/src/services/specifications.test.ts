import { SchemaBuilder } from '@directus/schema-builder';
import type { Accountability, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import knex from 'knex';
import { createTracker, MockClient, Tracker } from 'knex-mock-client';
import type { RequestBodyObject, SchemaObject } from 'openapi3-ts/oas30';
import type { MockedFunction } from 'vitest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fetchPermissions } from '../permissions/lib/fetch-permissions.js';
import { INTERNAL_EXTENSIONS, SpecificationService } from './index.js';

vi.mock('../permissions/lib/fetch-policies.js', () => ({
	fetchPolicies: vi.fn().mockResolvedValue([]),
}));

vi.mock('../permissions/lib/fetch-permissions.js', () => ({
	fetchPermissions: vi.fn().mockResolvedValue([]),
}));

const mockEnvOverrides = vi.hoisted(() => ({}) as Record<string, unknown>);

vi.mock('@directus/env', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@directus/env')>();
	const realEnv = actual.useEnv();

	const envWithOverrides = new Proxy(realEnv as Record<string, unknown>, {
		get(target, prop: string) {
			return prop in mockEnvOverrides ? mockEnvOverrides[prop] : target[prop];
		},
	});

	return {
		...actual,
		useEnv: vi.fn(() => envWithOverrides),
	};
});

class Client_PG extends MockClient {}

describe('Integration Tests', () => {
	let db: MockedFunction<Knex>;
	let tracker: Tracker;

	beforeAll(async () => {
		db = vi.mocked(knex.default({ client: Client_PG }));
		tracker = createTracker(db);
	});

	afterEach(() => {
		tracker.reset();
		vi.clearAllMocks();

		for (const key of Object.keys(mockEnvOverrides)) {
			delete mockEnvOverrides[key];
		}

		vi.mocked(fetchPermissions).mockResolvedValue([]);
	});

	const schema = new SchemaBuilder()
		.collection('test_table', (c) => {
			c.field('id').integer().primary().options({
				nullable: false,
			});

			c.field('blob').json();
		})
		.build();

	const schema2 = new SchemaBuilder()
		.collection('test_table', (c) => {
			c.field('id').integer().primary().options({
				nullable: false,
			});
		})
		.build();

	describe('Services / Specifications', () => {
		describe('oas', () => {
			describe('generate', () => {
				describe('schema', () => {
					it('returns untyped schema for json fields', async () => {
						const service = new SpecificationService({
							knex: db,
							schema,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const spec = await service.oas.generate();

						expect(spec.components?.schemas).toMatchObject({
							ItemsTestTable: {
								properties: {
									blob: { nullable: true },
								},
							},
						});

						const blobSchema = spec.components?.schemas?.['ItemsTestTable'] as SchemaObject | undefined;
						expect(blobSchema?.properties?.['blob']).not.toHaveProperty('type');
					});
				});

				describe('path', () => {
					it('requestBody for CreateItems POST path should not have type in schema', async () => {
						const service = new SpecificationService({
							knex: db,
							schema: schema2,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const spec = await service.oas.generate();
						const requestBody = spec.paths['/items/test_table']?.post?.requestBody as RequestBodyObject;

						const targetSchema = requestBody?.content?.['application/json']?.schema;

						expect(targetSchema).toHaveProperty('oneOf');
						expect(targetSchema).not.toHaveProperty('type');
					});

					it.each([
						{ label: 'collection list path', schema: schema2, path: '/items/test_table' },
						{
							label: 'system list path',
							schema: new SchemaBuilder()
								.collection('directus_users', (c) => {
									c.field('id').uuid().primary();
								})
								.build(),
							path: '/users',
						},
					])('retains Metadata schema and meta parameter on $label', async ({ schema, path }) => {
						const service = new SpecificationService({
							knex: db,
							schema,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const spec = await service.oas.generate();
						const getPath = spec.paths[path]?.get;

						const parameters = getPath?.parameters as { $ref?: string }[] | undefined;
						expect(parameters?.some((p) => p?.$ref === '#/components/parameters/Meta')).toBe(true);

						const getSchema = (
							getPath?.responses?.['200'] as { content?: { 'application/json'?: { schema?: unknown } } }
						)?.content?.['application/json']?.schema;

						expect(getSchema).toMatchObject({
							properties: { meta: { $ref: '#/components/schemas/Metadata' } },
						});

						expect(spec.components?.schemas).toHaveProperty('Metadata');
					});
				});

				describe('info.version (hashedVersion)', () => {
					it('is stable across callers with identical effective RBAC access', async () => {
						vi.mocked(fetchPermissions).mockResolvedValue([
							{ collection: 'test_table', action: 'read', fields: ['id'] } as any,
						]);

						const serviceA = new SpecificationService({
							knex: db,
							schema,
							accountability: { role: 'role-a', user: 'user-a', admin: false } as Accountability,
						});

						const serviceB = new SpecificationService({
							knex: db,
							schema,
							accountability: { role: 'role-b', user: 'user-b', admin: false } as Accountability,
						});

						const specA = await serviceA.oas.generate();
						const specB = await serviceB.oas.generate();

						expect(specA.info.version).toEqual(specB.info.version);
					});

					it('is stable regardless of collection enumeration order', async () => {
						const schemaAB = new SchemaBuilder()
							.collection('table_a', (c) => {
								c.field('id').integer().primary();
							})
							.collection('table_b', (c) => {
								c.field('id').integer().primary();
							})
							.build();

						const schemaBA = new SchemaBuilder()
							.collection('table_b', (c) => {
								c.field('id').integer().primary();
							})
							.collection('table_a', (c) => {
								c.field('id').integer().primary();
							})
							.build();

						const serviceAB = new SpecificationService({
							knex: db,
							schema: schemaAB,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const serviceBA = new SpecificationService({
							knex: db,
							schema: schemaBA,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const specAB = await serviceAB.oas.generate();
						const specBA = await serviceBA.oas.generate();

						expect(specAB.info.version).toEqual(specBA.info.version);
					});

					const articlesSchema = new SchemaBuilder()
						.collection('articles', (c) => {
							c.field('id').integer().primary();
							c.field('title').string();
							c.field('author').integer();
						})
						.collection('authors', (c) => {
							c.field('id').integer().primary();
							c.field('name').string();
						})
						.build();

					const authorRelation = new SchemaBuilder()
						.collection('articles', (c) => {
							c.field('id').integer().primary();
							c.field('author').m2o('authors');
						})
						.build().relations[0]!;

					async function versionFor(schema: SchemaOverview) {
						const service = new SpecificationService({
							knex: db,
							schema,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						return (await service.oas.generate()).info.version;
					}

					it.each<[string, (schema: SchemaOverview) => void]>([
						['collection note', (s) => (s.collections['articles']!.note = 'Published articles')],
						['collection singleton', (s) => (s.collections['articles']!.singleton = true)],
						['field note', (s) => (s.collections['articles']!.fields['title']!.note = 'Headline')],
						['field nullable', (s) => (s.collections['articles']!.fields['title']!.nullable = false)],
						['field default value', (s) => (s.collections['articles']!.fields['title']!.defaultValue = 'Untitled')],
						['field generated', (s) => (s.collections['articles']!.fields['title']!.generated = true)],
						['field type', (s) => (s.collections['articles']!.fields['title']!.type = 'text')],
						['field list', (s) => delete s.collections['articles']!.fields['title']],
						['collection primary key', (s) => (s.collections['authors']!.primary = 'name')],
						['m2o relation', (s) => s.relations.push(authorRelation)],
					])('changes when the %s changes', async (_, change) => {
						const changed = structuredClone(articlesSchema);
						change(changed);

						expect(await versionFor(changed)).not.toEqual(await versionFor(articlesSchema));
					});

					it.each<[string, (schema: SchemaOverview) => void]>([
						['field special', (s) => (s.collections['articles']!.fields['title']!.special = ['cast-json'])],
						['field searchable', (s) => (s.collections['articles']!.fields['title']!.searchable = false)],
						['collection sort field', (s) => (s.collections['articles']!.sortField = 'title')],
						['collection accountability', (s) => (s.collections['articles']!.accountability = null)],
					])('is unchanged when the %s changes', async (_, change) => {
						const changed = structuredClone(articlesSchema);
						change(changed);

						expect(await versionFor(changed)).toEqual(await versionFor(articlesSchema));
					});

					const relationalSchema = new SchemaBuilder()
						.collection('articles', (c) => {
							c.field('id').integer().primary();
							c.field('author').m2o('authors', 'articles');
							c.field('block').a2o(['authors', 'editors']);
						})
						.collection('authors', (c) => {
							c.field('id').integer().primary();
						})
						.collection('editors', (c) => {
							c.field('id').integer().primary();
						})
						.build();

					it.each<[string, (schema: SchemaOverview) => void]>([
						['m2o related collection', (s) => (s.relations[0]!.related_collection = 'editors')],
						['o2m alias field', (s) => (s.relations[0]!.meta!.one_field = 'posts')],
						['a2o collection field', (s) => (s.relations[1]!.meta!.one_collection_field = 'kind')],
						['a2o allowed collections', (s) => (s.relations[1]!.meta!.one_allowed_collections = ['authors'])],
					])('changes when the %s changes', async (_, change) => {
						const changed = structuredClone(relationalSchema);
						change(changed);

						expect(await versionFor(changed)).not.toEqual(await versionFor(relationalSchema));
					});

					const restrictedSchema = new SchemaBuilder()
						.collection('articles', (c) => {
							c.field('id').integer().primary();
							c.field('title').string();
							c.field('internal_notes').string();
						})
						.collection('secrets', (c) => {
							c.field('id').integer().primary();
						})
						.build();

					async function editorVersionFor(schema: SchemaOverview) {
						vi.mocked(fetchPermissions).mockResolvedValue([
							{ collection: 'articles', action: 'read', fields: ['id', 'title'] } as any,
						]);

						const service = new SpecificationService({
							knex: db,
							schema,
							accountability: { role: 'editor', user: 'editor-user', admin: false } as Accountability,
						});

						return (await service.oas.generate()).info.version;
					}

					it.each<[string, (schema: SchemaOverview) => void]>([
						['an unreadable collection', (s) => (s.collections['secrets']!.note = 'Internal')],
						['an unreadable field', (s) => (s.collections['articles']!.fields['internal_notes']!.note = 'Internal')],
					])('is unchanged for a non-admin when %s changes', async (_, change) => {
						const changed = structuredClone(restrictedSchema);
						change(changed);

						expect(await editorVersionFor(changed)).toEqual(await editorVersionFor(restrictedSchema));
					});

					it('changes for a non-admin when a readable field changes', async () => {
						const changed = structuredClone(restrictedSchema);
						changed.collections['articles']!.fields['title']!.note = 'Headline';

						expect(await editorVersionFor(changed)).not.toEqual(await editorVersionFor(restrictedSchema));
					});

					it('changes when a non-admin caller gains a permission action', async () => {
						const service = new SpecificationService({
							knex: db,
							schema: articlesSchema,
							accountability: { role: 'editor', user: 'editor-user', admin: false } as Accountability,
						});

						vi.mocked(fetchPermissions).mockResolvedValue([
							{ collection: 'articles', action: 'read', fields: ['*'] } as any,
						]);

						const readOnly = await service.oas.generate();

						vi.mocked(fetchPermissions).mockResolvedValue([
							{ collection: 'articles', action: 'read', fields: ['*'] } as any,
							{ collection: 'articles', action: 'update', fields: ['*'] } as any,
						]);

						const readAndUpdate = await service.oas.generate();

						expect(readAndUpdate.info.version).not.toEqual(readOnly.info.version);
					});

					it('differs between a signed-in user and a public caller with the same permissions', async () => {
						vi.mocked(fetchPermissions).mockResolvedValue([
							{ collection: 'articles', action: 'read', fields: ['*'] } as any,
						]);

						const userService = new SpecificationService({
							knex: db,
							schema: articlesSchema,
							accountability: { role: 'editor', user: 'editor-user', admin: false } as Accountability,
						});

						const publicService = new SpecificationService({
							knex: db,
							schema: articlesSchema,
							accountability: { role: null, user: null, admin: false } as Accountability,
						});

						const userSpec = await userService.oas.generate();
						const publicSpec = await publicService.oas.generate();

						expect(userSpec.info.version).not.toEqual(publicSpec.info.version);
					});
				});

				describe('$ref preservation in mergeWith', () => {
					it('detail path requestBody schema is a bare $ref, not a deep-merged object', async () => {
						const service = new SpecificationService({
							knex: db,
							schema: schema2,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const spec = await service.oas.generate();

						const patchBody = spec.paths['/items/test_table/{id}']?.patch?.requestBody as any;
						const bodySchema = patchBody?.content?.['application/json']?.schema;

						expect(bodySchema).toEqual({ $ref: '#/components/schemas/ItemsTestTable' });
					});

					it('singleton list path GET response data is a bare $ref, not a deep-merged object', async () => {
						const singletonSchema = new SchemaBuilder()
							.collection('settings', (c) => {
								c.field('id').integer().primary().options({ nullable: false });
							})
							.options({ singleton: true })
							.build();

						const service = new SpecificationService({
							knex: db,
							schema: singletonSchema,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const spec = await service.oas.generate();

						const responseData =
							spec.paths['/items/settings']?.get?.responses?.['200']?.content?.['application/json']?.schema?.properties
								?.data;

						expect(responseData).toEqual({ $ref: '#/components/schemas/ItemsSettings' });
					});
				});

				describe('security / tags assignment', () => {
					it('collection-specific tags array replaces the generic Items tag rather than appending to it', async () => {
						const service = new SpecificationService({
							knex: db,
							schema: schema2,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const spec = await service.oas.generate();

						// Each collection gets its own tag (e.g. 'ItemsTestTable') in place of the generic
						// 'Items' tag on the static /items/{collection} template this operation is cloned from.
						expect(spec.paths['/items/test_table']?.get?.tags).toEqual(['ItemsTestTable']);
					});
				});

				describe('public role security declarations', () => {
					it('stamps optional-auth security on operations accessible to the public role', async () => {
						vi.mocked(fetchPermissions).mockResolvedValueOnce([{ collection: 'test_table', action: 'read' } as any]);

						const service = new SpecificationService({
							knex: db,
							schema,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const spec = await service.oas.generate();

						// A publicly-readable route can also be called with auth (e.g. an authenticated
						// caller may see more fields than the public role), so every scheme stays listed
						// as an option alongside the no-auth entry ({}) rather than excluding auth.
						expect(spec.paths['/items/test_table']?.get?.security).toEqual([
							{},
							{ Auth: [] },
							{ KeyAuth: [] },
							{ CookieAuth: [] },
						]);
					});

					it('does not stamp optional-auth security on operations not accessible to the public role', async () => {
						const service = new SpecificationService({
							knex: db,
							schema,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const spec = await service.oas.generate();

						// Public role has no read access, so no optional-auth override is stamped. The
						// operation has no explicit security key and falls back to the document-level
						// default (Auth, KeyAuth, or CookieAuth required) via standard OAS3 inheritance.
						expect(spec.paths['/items/test_table']?.get?.security).toBeUndefined();
					});

					it('also stamps optional-auth security on system-collection operations accessible to the public role', async () => {
						vi.mocked(fetchPermissions).mockResolvedValueOnce([
							{ collection: 'directus_files', action: 'read' } as any,
						]);

						const systemSchema = new SchemaBuilder()
							.collection('directus_files', (c) => {
								c.field('id').uuid().primary();
							})
							.build();

						const service = new SpecificationService({
							knex: db,
							schema: systemSchema,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const spec = await service.oas.generate();

						expect(spec.paths['/files']?.get?.security).toEqual([
							{},
							{ Auth: [] },
							{ KeyAuth: [] },
							{ CookieAuth: [] },
						]);
					});

					it('always carries optional-auth security on GET /assets/{id}, regardless of directus_files RBAC', async () => {
						// AssetsService.getAsset() always serves the four branding file IDs referenced by
						// directus_settings (project_logo, public_background, public_foreground,
						// public_favicon) to anyone, regardless of directus_files RBAC - so this is a
						// statically-declared optional-auth operation (like GET /server/info), not one the
						// generator conditionally stamps based on the public role's access.
						vi.mocked(fetchPermissions).mockResolvedValue([]);

						const systemSchema = new SchemaBuilder()
							.collection('directus_files', (c) => {
								c.field('id').uuid().primary();
							})
							.build();

						const service = new SpecificationService({
							knex: db,
							schema: systemSchema,
							accountability: { role: 'some-role', admin: false } as Accountability,
						});

						const spec = await service.oas.generate();

						expect(spec.paths['/assets/{id}']?.get?.security).toEqual([
							{},
							{ Auth: [] },
							{ KeyAuth: [] },
							{ CookieAuth: [] },
						]);
					});
				});

				describe('hardcoded-open operations', () => {
					it('includes POST /users/register for a non-admin caller even without RBAC create-permission on directus_users', async () => {
						vi.mocked(fetchPermissions).mockResolvedValueOnce([
							{ collection: 'directus_users', action: 'read' } as any,
						]);

						const usersSchema = new SchemaBuilder()
							.collection('directus_users', (c) => {
								c.field('id').uuid().primary();
							})
							.build();

						const service = new SpecificationService({
							knex: db,
							schema: usersSchema,
							accountability: { role: 'editor', admin: false } as Accountability,
						});

						const spec = await service.oas.generate();

						// POST /users/register runs with accountability: null at runtime, so RBAC never
						// applies to it - its inclusion can't depend on the caller's own create-permission
						// on directus_users, which nobody grants since registration bypasses RBAC entirely.
						expect(spec.paths['/users/register']?.post).toBeDefined();
					});

					it('does not overwrite a hardcoded-open operation static security: [] with the optional-auth stamp', async () => {
						// GET /users/register/verify-email runs with accountability: null at runtime (its
						// own security: [] already says "no auth, ever"). Public having read access on
						// directus_users must not cause the generator to overwrite that with
						// OPTIONAL_AUTH_SECURITY, which would misleadingly imply auth is consulted.
						vi.mocked(fetchPermissions).mockResolvedValueOnce([
							{ collection: 'directus_users', action: 'read' } as any,
						]);

						const usersSchema = new SchemaBuilder()
							.collection('directus_users', (c) => {
								c.field('id').uuid().primary();
							})
							.build();

						const service = new SpecificationService({
							knex: db,
							schema: usersSchema,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const spec = await service.oas.generate();

						expect(spec.paths['/users/register/verify-email']?.get?.security).toEqual([]);
					});
				});

				describe('CookieAuth / RefreshTokenCookieAuth scheme coverage', () => {
					it('carries the static security declaration through for /auth/refresh and /auth/logout', async () => {
						const service = new SpecificationService({
							knex: db,
							schema,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const spec = await service.oas.generate();

						// The refresh token can be supplied in the request body (no scheme), the session
						// cookie (CookieAuth), or the refresh-token cookie (RefreshTokenCookieAuth) -
						// distinct from the spec-wide default, so both endpoints declare it explicitly.
						const expectedSecurity = [{}, { CookieAuth: [] }, { RefreshTokenCookieAuth: [] }];

						expect(spec.paths['/auth/refresh']?.post?.security).toEqual(expectedSecurity);
						expect(spec.paths['/auth/logout']?.post?.security).toEqual(expectedSecurity);
					});

					it('reflects custom SESSION_COOKIE_NAME / REFRESH_TOKEN_COOKIE_NAME env values in the scheme names', async () => {
						mockEnvOverrides['SESSION_COOKIE_NAME'] = 'custom_session_cookie';
						mockEnvOverrides['REFRESH_TOKEN_COOKIE_NAME'] = 'custom_refresh_cookie';

						const service = new SpecificationService({
							knex: db,
							schema,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const spec = await service.oas.generate();

						expect(spec.components?.securitySchemes?.['CookieAuth']).toMatchObject({
							name: 'custom_session_cookie',
						});

						expect(spec.components?.securitySchemes?.['RefreshTokenCookieAuth']).toMatchObject({
							name: 'custom_refresh_cookie',
						});
					});
				});

				describe('non-admin permission gating', () => {
					it("reduces the schema to only the caller's own permitted fields", async () => {
						vi.mocked(fetchPermissions).mockResolvedValueOnce([
							{ collection: 'test_table', action: 'read', fields: ['id'] } as any,
						]);

						const service = new SpecificationService({
							knex: db,
							schema,
							accountability: { role: 'some-role', admin: false } as Accountability,
						});

						const spec = await service.oas.generate();

						const itemSchema = spec.components?.schemas?.['ItemsTestTable'] as any;
						expect(itemSchema?.properties).toHaveProperty('id');
						expect(itemSchema?.properties).not.toHaveProperty('blob');
					});

					it('denies actions not explicitly granted for a collection the caller does have some access to', async () => {
						// Only a 'read' permission is granted for test_table, so it's present in the
						// resulting CollectionAccess map (read access triggers the collection's entry to
						// exist at all, which is also why it still gets a tag/schema generated), but
						// 'create'/'update'/'delete' were never touched for it and stay at their
						// initialized 'none' default rather than being absent.
						vi.mocked(fetchPermissions).mockResolvedValueOnce([
							{ collection: 'test_table', action: 'read', fields: ['id'] } as any,
						]);

						const service = new SpecificationService({
							knex: db,
							schema: schema2,
							accountability: { role: 'some-role', admin: false } as Accountability,
						});

						const spec = await service.oas.generate();

						expect(spec.paths?.['/items/test_table']?.get).toBeDefined();
						expect(spec.paths?.['/items/test_table']?.post).toBeUndefined();
						expect(spec.paths?.['/items/test_table']?.patch).toBeUndefined();
						expect(spec.paths?.['/items/test_table']?.delete).toBeUndefined();
					});

					it('excludes a collection entirely when the caller has no permissions for it at all', async () => {
						const multiSchema = new SchemaBuilder()
							.collection('test_table', (c) => {
								c.field('id').integer().primary().options({ nullable: false });
							})
							.collection('other_table', (c) => {
								c.field('id').integer().primary().options({ nullable: false });
							})
							.build();

						// No permissions at all are granted for test_table, so it's entirely absent from
						// the resulting CollectionAccess map - hasCollectionAccess must treat this the
						// same as an explicit 'none', not read the missing entry as having access.
						vi.mocked(fetchPermissions).mockResolvedValueOnce([
							{ collection: 'other_table', action: 'read', fields: ['id'] } as any,
						]);

						const service = new SpecificationService({
							knex: db,
							schema: multiSchema,
							accountability: { role: 'some-role', admin: false } as Accountability,
						});

						const spec = await service.oas.generate();

						expect(spec.paths?.['/items/test_table']).toBeUndefined();
						expect(spec.paths?.['/items/other_table']?.get).toBeDefined();
					});
				});

				describe("public accessibility does not widen a non-public caller's own access", () => {
					it('excludes an items path/method the caller cannot access, even when the public role can', async () => {
						// Caller has read (keeps the tag/schema alive) but not create; the public role has
						// create. The create path must still be absent, not merely un-stamped -
						// isPubliclyAccessible only adds the security override once hasPermission already passed.
						vi.mocked(fetchPermissions)
							.mockResolvedValueOnce([{ collection: 'test_table', action: 'read', fields: ['*'] } as any])
							.mockResolvedValueOnce([{ collection: 'test_table', action: 'create', fields: ['*'] } as any]);

						const service = new SpecificationService({
							knex: db,
							schema,
							accountability: { role: 'some-role', admin: false } as Accountability,
						});

						const spec = await service.oas.generate();

						expect(spec.paths?.['/items/test_table']?.get).toBeDefined();
						expect(spec.paths?.['/items/test_table']?.post).toBeUndefined();
					});

					it('excludes a system-collection path/method the caller cannot access, even when the public role can', async () => {
						vi.mocked(fetchPermissions)
							.mockResolvedValueOnce([{ collection: 'directus_files', action: 'read', fields: ['*'] } as any])
							.mockResolvedValueOnce([{ collection: 'directus_files', action: 'create', fields: ['*'] } as any]);

						const systemSchema = new SchemaBuilder()
							.collection('directus_files', (c) => {
								c.field('id').uuid().primary();
							})
							.build();

						const service = new SpecificationService({
							knex: db,
							schema: systemSchema,
							accountability: { role: 'some-role', admin: false } as Accountability,
						});

						const spec = await service.oas.generate();

						expect(spec.paths?.['/files']?.get).toBeDefined();
						expect(spec.paths?.['/files']?.post).toBeUndefined();
					});
				});

				describe('transitive schema $ref resolution', () => {
					it('backfills schemas that are only reachable via a $ref inside another required schema', async () => {
						const service = new SpecificationService({
							knex: db,
							schema,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const spec = await service.oas.generate();

						// `Schema` is always pulled in via OAS_REQUIRED_SCHEMAS and references `Collections`,
						// `Fields`, and `Relations` via $ref, but nothing else in `generate()` adds those three
						// directly. Without resolveSchemaRefs backfilling transitive dependencies, they would be
						// left as dangling $refs with no matching entry in components.schemas.
						expect(spec.components?.schemas).toHaveProperty('Schema');
						expect(spec.components?.schemas?.['Collections']).toBeDefined();
						expect(spec.components?.schemas?.['Fields']).toBeDefined();
						expect(spec.components?.schemas?.['Relations']).toBeDefined();
					});
				});

				describe('internal authoring directives', () => {
					// INTERNAL_EXTENSIONS are generator-internal: read during generation (auth gating,
					// schema inclusion) but not meant for consumers, so they must not surface in the spec.
					const METHODS = ['get', 'post', 'patch', 'delete', 'put', 'head', 'options'] as const;

					const mixedSchema = new SchemaBuilder()
						.collection('test_table', (c) => {
							c.field('id').integer().primary().options({ nullable: false });
						})
						.collection('directus_files', (c) => {
							c.field('id').uuid().primary();
						})
						.build();

					it('strips them from every emitted tag', async () => {
						const service = new SpecificationService({
							knex: db,
							schema: mixedSchema,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const spec = await service.oas.generate();

						// Covers a non-system tag (x-collection: ItemsTestTable), a system-collection
						// tag (x-collection: Files), and collection-less system tags (x-schemas +
						// x-authentication: Schema, Utilities).
						for (const tag of spec.tags ?? []) {
							for (const key of INTERNAL_EXTENSIONS) {
								expect(tag).not.toHaveProperty(key);
							}
						}
					});

					it('strips them from every emitted operation while preserving the security that encodes them', async () => {
						const service = new SpecificationService({
							knex: db,
							schema: mixedSchema,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const spec = await service.oas.generate();

						for (const pathItem of Object.values(spec.paths ?? {})) {
							for (const method of METHODS) {
								const operation = (pathItem as any)?.[method];
								if (!operation) continue;

								for (const key of INTERNAL_EXTENSIONS) {
									expect(operation).not.toHaveProperty(key);
								}
							}
						}

						// x-authentication: none is consumed to mark hardcoded-open operations; the
						// consumer-facing encoding of that is security: [], which must survive the strip.
						expect(spec.paths['/auth/login']?.post?.security).toEqual([]);
					});

					it('strips them from every emitted schema component', async () => {
						const service = new SpecificationService({
							knex: db,
							schema: mixedSchema,
							accountability: { role: 'admin', admin: true } as Accountability,
						});

						const spec = await service.oas.generate();

						// generateComponents stamps x-collection onto schemas (the collection they
						// represent); strip it so the internal collection name doesn't reach consumers.
						for (const schema of Object.values(spec.components?.schemas ?? {})) {
							for (const key of INTERNAL_EXTENSIONS) {
								expect(schema).not.toHaveProperty(key);
							}
						}
					});
				});
			});
		});
	});
});
