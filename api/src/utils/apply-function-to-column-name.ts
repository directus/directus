import { REGEX_BETWEEN_PARENS } from '@directus/constants';

/**
 * Takes in a column name, and transforms the original name with the generated column name based on
 * the applied function.
 *
 * @example
 *
 * ```js
 * applyFunctionToColumnName('year(date_created)');
 * // => "date_created_year"
 * ```
 */
export function applyFunctionToColumnName(column: string): string {
	const columnName = column.match(REGEX_BETWEEN_PARENS)?.[1];

	if (!columnName) return column;

	const functionName = column.split('(')[0];

	if (functionName === 'json') {
		const slug = columnName.replace(/[.[\],\s]+/g, '_');
		return `${slug}${slug.endsWith('_') ? '' : '_'}${functionName}`;
	}

	return `${columnName}_${functionName}`;
}
