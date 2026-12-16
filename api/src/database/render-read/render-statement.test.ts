import createKnex from 'knex';
import { describe, expect, test } from 'vitest';
import { schema } from '../../test-utils/build-ast.js';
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
			// The window's and the outer query's; none inside
			expect(sql.match(/order by/g)).toHaveLength(2);
			expect(bindings).toEqual([1, 2, 1, 3, 100]);
		});

		test('should number the wrapper rows by the inner query order', () => {
			const { sql } = render({ _filter: { article: { tags: { tags_id: { name: { _eq: 'a' } } } } }, _limit: 2 });

			expect(sql).toMatch(
				/row_number\(\) over \(partition by `comments`.`article` order by `inner`.`\w+` asc, `comments`.`id` asc\)/,
			);

			// The window's and the outer query's; none inside
			expect(sql.match(/order by/g)).toHaveLength(2);
		});

		test('should keep the first row per item of a multi-relational sort, without a limit inside', () => {
			const { sql } = render({ _sort: ['article.tags.tags_id'], _limit: 2 });

			expect(sql).toContain('`inner`.`directus_row_number` = ?');
			expect(sql).toMatch(/order by `directus_o2m_key` asc, `directus_o2m_row` asc limit \? *$/);
			expect(sql.match(/ limit /g)).toHaveLength(1);
		});
	});
});
