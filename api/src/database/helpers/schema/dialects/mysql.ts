import assert from 'node:assert';
import { toArray } from '@directus/utils';
import type { Knex } from 'knex';
import { getDefaultIndexName } from '../../../../utils/get-default-index-name.js';
import { type CreateIndexOptions, type DatabaseVersion, SchemaHelper, type SortRecord } from '../types.js';

let lowerCaseTableNames: number | undefined;

export class SchemaHelperMySQL extends SchemaHelper {
	override generateIndexName(
		type: 'unique' | 'foreign' | 'index',
		collection: string,
		fields: string | string[],
	): string {
		return getDefaultIndexName(type, collection, fields, { maxLength: 64 });
	}

	override async changePrimaryKey(table: string, to: string | string[]): Promise<void> {
		const primaryColumns = toArray(to);
		const placeholders = primaryColumns.map(() => '??').join(', ');

		// validate input
		assert(primaryColumns.length > 0, 'At least 1 "to" column is required');
		assert(primaryColumns[0] && primaryColumns[0].length > 0, '"to" column cannot be empty');

		await this.knex.raw(`ALTER TABLE ?? DROP PRIMARY KEY, ADD PRIMARY KEY (${placeholders})`, [
			table,
			...primaryColumns,
		]);
	}

	// https://dev.mysql.com/doc/refman/8.4/en/information-functions.html#function_version
	// https://mariadb.com/kb/en/version/
	override async getVersion(): Promise<DatabaseVersion | null> {
		try {
			const [row] = await this.knex.select(this.knex.raw('version() as version'));
			const raw = row?.version;

			if (typeof raw !== 'string') return null;

			if (/mariadb/i.test(raw)) {
				// "11.8.3-MariaDB-ubu2404", older versions prefix it with "5.5.5-" for old MySQL clients
				const version = this.toMajorMinor(raw, /(\d+)\.(\d+)\.\d+-MariaDB/i);
				return version ? { version, vendor: 'mariadb' } : null;
			}

			// "8.4.7", or "8.0.mysql_aurora.3.04.0" where 8.0 is the MySQL version Aurora is compatible with
			const version = this.toMajorMinor(raw);

			return version ? { version, vendor: raw.includes('mysql_aurora') ? 'aurora' : 'mysql' } : null;
		} catch {
			return null;
		}
	}

	override async getDatabaseSize(): Promise<number | null> {
		try {
			const result = (await this.knex
				.sum('size AS size')
				.from(
					this.knex
						.select(this.knex.raw('data_length + index_length AS size'))
						.from('information_schema.TABLES')
						.where('table_schema', '=', this.knex.raw('DATABASE()'))
						.as('size'),
				)) as Record<string, any>[];

			return result[0]?.['size'] ? Number(result[0]?.['size']) : null;
		} catch {
			return null;
		}
	}

	override addInnerSortFieldsToGroupBy(
		groupByFields: (string | Knex.Raw)[],
		sortRecords: SortRecord[],
		hasRelationalSort: boolean,
	) {
		if (hasRelationalSort) {
			/*
			** MySQL **

			MySQL only requires all selected sort columns that are not functionally dependent on the primary key to be included.

			> If the ONLY_FULL_GROUP_BY SQL mode is enabled (which it is by default),
				MySQL rejects queries for which the select list, HAVING condition, or ORDER BY list refer to
				nonaggregated columns that are neither named in the GROUP BY clause nor are functionally dependent on them.

			https://dev.mysql.com/doc/refman/8.4/en/group-by-handling.html

			MySQL allows aliases to be used in the GROUP BY clause

			> You can use the alias in GROUP BY, ORDER BY, or HAVING clauses to refer to the column:

			https://dev.mysql.com/doc/refman/8.4/en/problems-with-alias.html

			** MariaDB **

			MariaDB does not document how it supports functional dependent columns in GROUP BY clauses.
			But testing shows that it does support the same features as MySQL in this area.

			MariaDB allows aliases to be used in the GROUP BY clause

			> The GROUP BY expression can be a computed value, and can refer back to an identifer specified with AS.

			https://mariadb.com/kb/en/group-by/#group-by-examples
			 */

			groupByFields.push(...sortRecords.map(({ alias }) => alias));
		}
	}

	override async createIndex(
		collection: string,
		field: string,
		options: CreateIndexOptions = {},
	): Promise<Knex.SchemaBuilder> {
		const isUnique = Boolean(options.unique);
		const constraintName = this.generateIndexName(isUnique ? 'unique' : 'index', collection, field);

		const blockingQuery = this.knex.raw(`CREATE ${isUnique ? 'UNIQUE ' : ''}INDEX ?? ON ?? (??)`, [
			constraintName,
			collection,
			field,
		]);

		if (options.attemptConcurrentIndex) {
			/*
			Seems it is not possible to determine whether "ALGORITHM=INPLACE LOCK=NONE" will be supported
			so we're just going to send it and fall back to blocking index creation on error

			https://dev.mysql.com/doc/refman/8.4/en/create-index.html#:~:text=engine%20is%20changed.-,Table%20Copying%20and%20Locking%20Options,-ALGORITHM%20and%20LOCK
			*/
			return this.knex
				.raw(`CREATE ${isUnique ? 'UNIQUE ' : ''}INDEX ?? ON ?? (??) ALGORITHM=INPLACE LOCK=NONE`, [
					constraintName,
					collection,
					field,
				])
				.catch(() => blockingQuery);
		}

		return blockingQuery;
	}

	override async parseCollectionName(collection: string): Promise<string> {
		if (lowerCaseTableNames === undefined) {
			const result = await this.knex.raw('SELECT @@lower_case_table_names AS lctn');
			lowerCaseTableNames = Number(result[0]?.[0]?.lctn ?? 0);
		}

		if (lowerCaseTableNames === 1) {
			return collection.toLowerCase();
		}

		return collection;
	}
}
