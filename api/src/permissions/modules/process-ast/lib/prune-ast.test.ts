import { SchemaBuilder } from '@directus/schema-builder';
import type { Permission, Query, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { describe, expect, test } from 'vitest';
import { getAstFromQuery } from '../../../../database/get-ast-from-query/get-ast-from-query.js';
import type { A2MNode, AST, ChildNode } from '../../../../types/ast.js';
import { pruneAst } from './prune-ast.js';

const SHADOW = 'directus_shadow_articles';

const builtSchema = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('date').dateTime();
		c.field('author').m2o('users');
		c.field('links').o2m('links', 'article_id');
	})
	.collection('users', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.collection('links', (c) => {
		c.field('id').id();
		c.field('url').string();
	})
	.collection('blocks', (c) => {
		c.field('id').id();
		c.field('content').m2a(['text', 'hero']);
	})
	.collection('text', (c) => {
		c.field('id').id();
	})
	.collection('hero', (c) => {
		c.field('id').id();
	})
	.build();

const schema = {
	...builtSchema,
	versioning: {
		articles: { shadow: { collection: SHADOW } },
		users: { shadow: { collection: 'directus_shadow_users' } },
	},
} as unknown as SchemaOverview;

const context = { schema, knex: {} as Knex };

function grant(collection: string, fields: string[] = ['*']): Permission {
	return {
		policy: 'policy',
		collection,
		action: 'read',
		fields,
		permissions: {},
		validation: null,
		presets: null,
	};
}

function prune(
	collection: string,
	query: Query,
	permissions: Permission[] | null,
	options: { versioned?: boolean; schema?: SchemaOverview } = {},
) {
	const pruneContext = { ...context, schema: options.schema ?? schema };
	const ast = getAstFromQuery({ collection, query, versioned: options.versioned }, pruneContext);
	pruneAst(ast, permissions, pruneContext);
	return ast;
}

function keys(children: ChildNode[]) {
	return children.map((child) => `${child.type}:${child.fieldKey}`);
}

function child(ast: AST, fieldKey: string) {
	return ast.children.find((child) => child.fieldKey === fieldKey);
}

describe('fields', () => {
	test('drops the fields * expands to that are not readable', () => {
		const ast = prune('articles', { fields: ['*'] }, [grant('articles', ['id', 'title'])]);

		expect(keys(ast.children)).toEqual(['field:id', 'field:title']);
	});

	test('keeps the fields requested by name, for validateAst to reject', () => {
		const ast = prune('articles', { fields: ['*', 'date'] }, [grant('articles', ['id'])]);

		expect(keys(ast.children)).toEqual(['field:id', 'field:date']);
	});

	test('combines the fields of every permission of the collection', () => {
		const ast = prune('articles', { fields: ['*'] }, [grant('articles', ['id']), grant('articles', ['date'])]);

		expect(keys(ast.children)).toEqual(['field:id', 'field:date']);
	});

	test('drops all fields of a collection without readable fields, even the ones requested by name', () => {
		const ast = prune('articles', { fields: ['id', 'title'] }, [grant('articles', [])]);

		expect(ast.children).toEqual([]);
	});

	test('drops aliases * expands to when the aliased field is not readable', () => {
		const ast = prune('articles', { fields: ['*'], alias: { heading: 'title', year: 'year(date)' } }, [
			grant('articles', ['id', 'title']),
		]);

		expect(keys(ast.children)).toEqual(['field:id', 'field:title', 'field:heading']);
	});
});

describe('relations', () => {
	test('drops a relation to a collection without read access, even when requested by name', () => {
		const ast = prune('articles', { fields: ['id', 'author.name', 'links.url'] }, [grant('articles'), grant('links')]);

		expect(keys(ast.children)).toEqual(['field:id', 'o2m:links']);
	});

	test('keeps the regular field of a dropped relation', () => {
		const ast = prune('articles', { fields: ['id', 'author', 'author.name'] }, [grant('articles')]);

		expect(keys(ast.children)).toEqual(['field:id', 'field:author']);
	});

	test('drops the regular field of a kept relation', () => {
		const ast = prune('articles', { fields: ['id', 'author', 'author.name'] }, [grant('articles'), grant('users')]);

		expect(keys(ast.children)).toEqual(['field:id', 'm2o:author']);
	});

	test('drops a relation *.* expands to when its field is not readable', () => {
		const ast = prune('articles', { fields: ['*.*'] }, [
			grant('articles', ['id', 'links']),
			grant('users'),
			grant('links'),
		]);

		expect(keys(ast.children)).toEqual(['o2m:links', 'field:id']);
	});

	test('prunes nested levels by the permissions of their collection', () => {
		const ast = prune('articles', { fields: ['author.*'] }, [grant('articles'), grant('users', ['name'])]);

		expect(keys((child(ast, 'author') as { children: ChildNode[] }).children)).toEqual(['field:name']);
	});

	test('drops the related collections of an a2o relation without read access', () => {
		const ast = prune('blocks_content', { fields: ['item.*'] }, [grant('blocks_content'), grant('text')]);
		const a2o = child(ast, 'item') as A2MNode;

		expect(a2o.names).toEqual(['text']);
		expect(Object.keys(a2o.children)).toEqual(['text']);
		expect(Object.keys(a2o.query)).toEqual(['text']);
		expect(Object.keys(a2o.relatedKey)).toEqual(['text']);
	});

	test('keeps an inactive a2o collection requested by name, for validateAst to reject', () => {
		const inactiveSchema = {
			...schema,
			collections: { ...schema.collections, hero: { ...schema.collections['hero']!, status: 'inactive' } },
		} as SchemaOverview;

		const ast = prune('blocks_content', { fields: ['item:hero.id'] }, [grant('blocks_content')], {
			schema: inactiveSchema,
		});

		expect((child(ast, 'item') as A2MNode).names).toEqual(['hero']);
	});
});

describe('default sort', () => {
	test('replaces a default sort on a field that is not readable with the first readable field', () => {
		const ast = prune('articles', { fields: ['title'] }, [grant('articles', ['title', 'date'])]);

		expect(ast.query.sort).toEqual(['title']);
	});

	test('removes the default sort when no field is readable', () => {
		const ast = prune('articles', { fields: ['title'] }, [grant('articles', [])]);

		expect(ast.query.sort).toBeNull();
	});

	test('keeps a requested sort on a field that is not readable, for validateAst to reject', () => {
		const ast = prune('articles', { fields: ['title'], sort: ['id'] }, [grant('articles', ['title'])]);

		expect(ast.query.sort).toEqual(['id']);
	});

	test('replaces the default sort of o2m relations', () => {
		const ast = prune('articles', { fields: ['links.url'] }, [grant('articles'), grant('links', ['url'])]);

		expect((child(ast, 'links') as { query: Query }).query.sort).toEqual(['url']);
	});
});

describe('versioned', () => {
	test('reads the fields of the shadow table as well', () => {
		const ast = prune('articles', { fields: ['*'] }, [grant('articles', ['id']), grant(SHADOW, ['title'])], {
			versioned: true,
		});

		expect(keys(ast.children)).toEqual(['field:id', 'field:title', 'version:directus_version.id']);
	});

	test('keeps a relation to a collection with access to only its shadow table', () => {
		const ast = prune(
			'articles',
			{ fields: ['id', 'author.name'] },
			[grant('articles'), grant('directus_shadow_users')],
			{ versioned: true },
		);

		expect(keys(ast.children)).toEqual(['field:id', 'm2o:author']);
	});

	test('drops a relation to a collection without access to it or its shadow table', () => {
		const ast = prune('articles', { fields: ['id', 'author.name'] }, [grant('articles')], { versioned: true });

		expect(keys(ast.children)).toEqual(['field:id']);
	});
});

test('only deduplicates without permissions to check', () => {
	const ast = prune('articles', { fields: ['*', 'author.name'] }, null);

	expect(keys(ast.children)).toEqual(['field:id', 'field:title', 'field:date', 'm2o:author', 'o2m:links']);
});
