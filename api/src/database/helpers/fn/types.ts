import { parseJSON } from '@directus/utils';
import type { Knex } from 'knex';
import { DatabaseHelper } from '../types.js';

export type FnHelperOptions = {
	/** The field's type and database type */
	type: string | undefined;
	dbType: string | null | undefined;
	jsonPath: string | undefined;
	/** Controls the return type of the JSON extraction expression. 'text' for WHERE/ORDER BY clauses, 'numeric' for numeric comparisons. Omit (or pass undefined) for native JSON output. */
	jsonReturnType?: 'text' | 'numeric' | undefined;
};

export abstract class FnHelper extends DatabaseHelper {
	abstract year(table: string, column: string, options?: FnHelperOptions): Knex.Raw;
	abstract month(table: string, column: string, options?: FnHelperOptions): Knex.Raw;
	abstract week(table: string, column: string, options?: FnHelperOptions): Knex.Raw;
	abstract day(table: string, column: string, options?: FnHelperOptions): Knex.Raw;
	abstract weekday(table: string, column: string, options?: FnHelperOptions): Knex.Raw;
	abstract hour(table: string, column: string, options?: FnHelperOptions): Knex.Raw;
	abstract minute(table: string, column: string, options?: FnHelperOptions): Knex.Raw;
	abstract second(table: string, column: string, options?: FnHelperOptions): Knex.Raw;
	abstract count(table: string, column: string, options?: FnHelperOptions): Knex.Raw;
	abstract json(table: string, column: string, options?: FnHelperOptions): Knex.Raw;

	/**
	 * Parse a value returned from a json() function query.
	 * Most databases return objects/arrays as stringified JSON — override this to skip parsing
	 * for drivers that already deserialize the result (e.g. the pg driver for PostgreSQL).
	 */
	parseJsonResult(value: unknown): unknown {
		if (typeof value !== 'string') return value;

		try {
			const parsed = parseJSON(value);
			if (typeof parsed === 'object' && parsed !== null) return parsed;
		} catch {
			// keep original string value (e.g. actual string data in the JSON path)
		}

		return value;
	}
}
