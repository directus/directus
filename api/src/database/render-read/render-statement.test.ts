import type { Filter, Permission } from '@directus/types';
import createKnex from 'knex';
import { describe, expect, test } from 'vitest';
import { rulesFrom, schema } from '../../test-utils/build-ast.js';
import { buildAst } from '../build-ast/build-ast.js';
import { planRead } from '../plan-read/plan-read.js';
import { renderStatement } from './render-statement.js';

describe('renderStatement', () => {
	const knex = createKnex({ client: 'sqlite3', useNullAsDefault: true });

	test('should cast string keys for an integer link column', () => {
		const { root } = planRead(
			buildAst({ collection: 'articles', query: { fields: ['item:pages.title'] } }, { schema, rules: null }),
		);

		const params = { keys: [['1', '3']], pagination: null };

		expect(renderStatement(root.nested[0]!.statement, params, { knex, schema }).toSQL().bindings).toContain(1);
	});

	describe('an a2o key column without a text type', () => {
		const uuidSchema = structuredClone(schema);
		uuidSchema.collections['articles']!.fields['item']!.type = 'uuid';

		const render = (collection: string, filter: Filter) => {
			const ast = buildAst({ collection, query: { fields: ['id'], filter } }, { schema: uuidSchema, rules: null });
			const params = { keys: [], pagination: null };

			return renderStatement(planRead(ast).root.statement, params, { knex, schema: uuidSchema }).toSQL().sql;
		};

		test('should join on both keys cast', () => {
			expect(render('articles', { 'item:pages': { title: { _eq: 'a' } } })).toMatch(
				/and CAST\(`articles`\.`item` AS CHAR\(255\)\) = CAST\(`\w+`\.`id` AS CHAR\(255\)\)/,
			);
		});

		test('should select the related key cast in an o2a _some', () => {
			const filter = { '$FOLLOW(articles, item, collection)': { _some: { title: { _eq: 'a' } } } };

			expect(render('pages', filter)).toMatch(
				/CAST\(`pages`\.`id` AS CHAR\(255\)\) in \(select CAST\(`\w+`\.`item` AS CHAR\(255\)\) AS `item` from/,
			);
		});
	});

	describe('_json', () => {
		const render = (filter: Filter, rows: Partial<Permission>[] | null = null) => {
			const ast = buildAst(
				{ collection: 'articles', query: { fields: ['id'], filter } },
				{ schema, rules: rows ? rulesFrom(rows) : null },
			);

			return renderStatement(planRead(ast).root.statement, { keys: [], pagination: null }, { knex, schema }).toSQL();
		};

		test('should compare the value at each path, as a number for a numeric value', () => {
			const { sql, bindings } = render({ data: { _json: { 'a.b': { _gt: 3 }, c: { _nin: ['x'] } } } } as Filter);

			expect(sql).toContain(
				'where (json_extract(`articles`.`data`, ?) > ? and (not (json_extract(`articles`.`data`, ?) in (?)) or json_extract(`articles`.`data`, ?) is null))',
			);

			expect(bindings.slice(0, 5)).toEqual(['$.a.b', 3, '$.c', 'x', '$.c']);
		});

		test('should AND the guards of a guarded JSON field instead of reading it through CASE WHEN', () => {
			const { sql } = render({ data: { _json: { a: { _null: true } } } } as Filter, [
				{ collection: 'articles', fields: ['id'] },
				{ collection: 'articles', fields: ['data'], permissions: { status: { _eq: 'p' } } },
			]);

			expect(sql).toContain('((`articles`.`status` = ?) and json_extract(`articles`.`data`, ?) is null)');
			expect(sql).not.toContain('CASE WHEN');
		});
	});

	describe('_some and _none after an m2o', () => {
		const filter = (operator: string) => ({
			author: { '$FOLLOW(articles, author)': { [operator]: { title: { _eq: 'a' } } } },
		});

		const render = (query: Record<string, unknown>, rows: Partial<Permission>[] | null = null) => {
			const ast = buildAst(
				{ collection: 'articles', query: { fields: ['id'], ...query } },
				{
					schema,
					rules: rows ? rulesFrom(rows) : null,
				},
			);

			return renderStatement(planRead(ast).root.statement, { keys: [], pagination: null }, { knex, schema }).toSQL()
				.sql;
		};

		test('should match the key of the joined m2o against the related keys', () => {
			expect(render({ filter: filter('_some') })).toMatch(
				/left join `users` as `(\w+)` on `articles`\.`author` = `\1`\.`id` where `\1`\.`id` in \(select `\w+`\.`author` from `articles`/,
			);
		});

		test('should read the key as NULL where the m2o field is not readable', () => {
			const rows = [
				{ collection: 'articles', fields: ['id', 'title'] },
				{ collection: 'articles', permissions: { status: { _eq: 'published' } }, fields: ['*'] },
				{ collection: 'users', fields: ['*'] },
			];

			const sql = render({ filter: filter('_none') }, rows);
			const key = /\(CASE WHEN \(`articles`\.`status` = \?\) THEN `\w+`\.`id` END\)/.source;

			// An article whose author can't be read, or has none, has no related articles, so `_none` matches it
			expect(sql).toMatch(new RegExp(`\\(not \\(${key} in \\(select .+\\) or ${key} is null\\)`));
		});
	});

	describe('per parent', () => {
		const render = (deep: Record<string, unknown>) => {
			const query = { fields: ['comments.text'], deep: { comments: deep } };
			const { root } = planRead(buildAst({ collection: 'articles', query }, { schema, rules: null }));
			const params = { keys: [[1, 2]], pagination: { limit: 100, offset: 0, page: null } };

			return renderStatement(root.nested[0]!.statement, params, { knex, schema }).toSQL();
		};

		test('should number the rows within their parent and keep the window, in parent and row order', () => {
			const { sql, bindings } = render({ _limit: 2, _offset: 1, _sort: ['-text'] });

			expect(sql).toContain(
				'row_number() over (partition by `comments`.`article` order by `comments`.`text` desc, `comments`.`id` asc)',
			);

			expect(sql).toMatch(/^select `text`, `article`, `id` from \(select /);
			expect(sql).toContain('`directus_o2m_row` > ? and `directus_o2m_row` <= ?');
			expect(sql).toMatch(/order by `directus_o2m_key` asc, `directus_o2m_row` asc limit \? *$/);
			expect(sql.match(/order by/g)).toHaveLength(2);
			expect(bindings).toEqual([1, 2, 1, 3, 100]);
		});

		test('should read a filter through an o2m as a subquery, without a wrapper', () => {
			const { sql } = render({ _filter: { article: { tags: { tags_id: { name: { _eq: 'a' } } } } }, _limit: 2 });

			expect(sql).not.toContain('`inner`');
			expect(sql).toMatch(/in \(select/);
		});

		test('should keep the first row per item of a multi-relational sort, without a limit inside', () => {
			const { sql } = render({ _sort: ['article.tags.tags_id'], _limit: 2 });

			expect(sql).toContain('`inner`.`directus_row_number` = ?');
			expect(sql).toMatch(/order by `directus_o2m_key` asc, `directus_o2m_row` asc limit \? *$/);
			expect(sql.match(/ limit /g)).toHaveLength(1);
		});
	});
});
