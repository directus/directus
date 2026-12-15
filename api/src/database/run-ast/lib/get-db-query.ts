import { useEnv } from '@directus/env';
import type { Filter, Query } from '@directus/types';
import type { Knex } from 'knex';
import { cloneDeep } from 'lodash-es';
import type { ActionRules, Context } from '../../../permissions/types.js';
import type { FieldNode, FunctionFieldNode, O2MNode } from '../../../types/ast.js';
import { extractFunctionName } from '../../../utils/extract-function-name.js';
import { getCollectionFromAlias } from '../../../utils/get-collection-from-alias.js';
import type { AliasMap } from '../../../utils/get-column-path.js';
import { splitFieldPath } from '../../../utils/split-field-path.js';
import { getRowKeyColumns } from '../../../versioning/schema.js';
import { getHelpers } from '../../helpers/index.js';
import { applyCaseWhen } from '../utils/apply-case-when.js';
import { applyFunctionToColumnName } from '../utils/apply-function-to-column-name.js';
import { generateQueryAlias } from '../utils/generate-alias.js';
import { getColumnPreprocessor } from '../utils/get-column-pre-processor.js';
import { getColumn } from '../utils/get-column.js';
import { getNodeAlias } from '../utils/get-field-alias.js';
import { getInnerQueryColumnPreProcessor } from '../utils/get-inner-query-column-pre-processor.js';
import { withPreprocessBindings } from '../utils/with-preprocess-bindings.js';
import applyQuery from './apply-query/index.js';
import { applyLimit } from './apply-query/pagination.js';
import { applySort, type ColumnSortRecord } from './apply-query/sort.js';

export type DBQueryOptions = {
	table: string;
	fieldNodes: (FieldNode | FunctionFieldNode)[];
	o2mNodes: O2MNode[];
	query: Query;
	cases: Filter[];
	/** Rules of the cases, which also restrict the related items of relational filters and search. `null` for full access */
	rules: ActionRules | null;
	permissionsOnly?: boolean;
	/** Rows to read from instead of the table, exposed under the table name */
	source?: Knex.QueryBuilder | undefined;
};

export function getDBQuery(
	{ table, fieldNodes, o2mNodes, query, cases, rules, permissionsOnly, source }: DBQueryOptions,
	{ knex, schema }: Context,
): Knex.QueryBuilder {
	const aliasMap: AliasMap = Object.create(null);
	const { QUERY_LIMIT_DEFAULT } = useEnv();
	const preProcess = getColumnPreprocessor(knex, schema, table, cases, rules, aliasMap, permissionsOnly);
	const queryCopy = cloneDeep(query);
	const helpers = getHelpers(knex);
	const from = () => (source ? knex.from(source.clone().as(table)) : knex.from(table));

	const hasCaseWhen =
		o2mNodes.some((node) => node.whenCase && node.whenCase.length > 0) ||
		fieldNodes.some((node) => node.whenCase && node.whenCase.length > 0);

	queryCopy.limit = typeof queryCopy.limit === 'number' ? queryCopy.limit : QUERY_LIMIT_DEFAULT;

	// Queries with aggregates and groupBy will not have duplicate result
	if (queryCopy.aggregate || queryCopy.group) {
		const flatQuery = from();

		const fieldNodeMap = Object.fromEntries(
			fieldNodes.map((node, index): [string, [FieldNode | FunctionFieldNode, number]] => [
				node.fieldKey,
				[node, index],
			]),
		);

		const groupFieldNodes = queryCopy.group?.map((field) => fieldNodeMap[field]![0]) ?? [];

		// Map the group fields to their respective field nodes
		const groupWhenCases = hasCaseWhen ? groupFieldNodes.map((node) => node.whenCase ?? []) : undefined;

		// Determine the number of aggregates that will be selected
		const aggregateCount = Object.entries(queryCopy.aggregate ?? {}).reduce(
			(acc, [_, fields]) => acc + fields.length,
			0,
		);

		// Map the group field to their respective select column positions (1 based, offset by the number of aggregate terms that are applied in applyQuery)
		// The positions need to be offset by the number of aggregate terms, since the aggregate terms are selected first
		const groupColumnPositions = queryCopy.group?.map((field) => fieldNodeMap[field]![1] + 1 + aggregateCount) ?? [];

		const dbQuery = applyQuery(knex, table, flatQuery, queryCopy, schema, cases, rules, {
			aliasMap,
			groupWhenCases,
			groupColumnPositions,
		}).query;

		flatQuery.select(fieldNodes.map((node) => preProcess(node)));

		if (
			helpers.capabilities.supportsDeduplicationOfParameters() &&
			!helpers.capabilities.supportsColumnPositionInGroupBy()
		) {
			withPreprocessBindings(knex, dbQuery);
		}

		return dbQuery;
	}

	const rowKeyColumns = getRowKeyColumns(schema, table);
	const dbQuery = from();
	let sortRecords: ColumnSortRecord[] | undefined;
	const innerQuerySortRecords: { alias: string; order: 'asc' | 'desc'; column: Knex.Raw }[] = [];
	let hasMultiRelationalSort: boolean | undefined;

	if (queryCopy.sort) {
		const fieldAliasMap: Record<string, string> = { ...(queryCopy.alias ?? {}) };

		for (const node of fieldNodes) {
			if (node.type === 'functionField' && extractFunctionName(node.name) === 'json') {
				fieldAliasMap[applyFunctionToColumnName(node.fieldKey)] = node.name;
			}
		}

		const sortResult = applySort(knex, schema, dbQuery, queryCopy.sort, table, aliasMap, {
			aggregate: queryCopy.aggregate,
			returnRecords: true,
			fieldAliasMap,
		});

		if (sortResult) {
			sortRecords = sortResult.sortRecords;
			hasMultiRelationalSort = sortResult.hasMultiRelationalSort;
		}
	}

	const { hasMultiRelationalFilter } = applyQuery(knex, table, dbQuery, queryCopy, schema, cases, rules, {
		aliasMap,
		isInnerQuery: true,
		hasMultiRelationalSort,
	});

	const needsInnerQuery = hasMultiRelationalSort || hasMultiRelationalFilter;

	if (needsInnerQuery) {
		dbQuery.select(rowKeyColumns.map((column) => `${table}.${column}`));

		// Only add distinct if there are no case/when constructs, since otherwise we rely on group by
		if (!hasCaseWhen) dbQuery.distinct();
	} else {
		dbQuery.select(fieldNodes.map((node) => preProcess(node)));

		// Add flags for o2m fields with case/when to the let the DB to the partial item permissions
		dbQuery.select(
			o2mNodes
				.filter((node) => node.whenCase && node.whenCase.length > 0)
				.map((node) => {
					const columnCases = node.whenCase!.map((index) => cases[index]!);
					return applyCaseWhen(
						{
							column: knex.raw(1),
							columnCases,
							aliasMap,
							cases,
							table,
							alias: node.fieldKey,
							rules,
						},
						{ knex, schema },
					);
				}),
		);
	}

	if (sortRecords) {
		// Clears the order if any, eg: from MSSQL offset
		dbQuery.clear('order');

		if (needsInnerQuery) {
			let orderByString = '';
			const orderByFields: Knex.Raw[] = [];

			sortRecords.map((sortRecord, index) => {
				if (orderByString.length !== 0) {
					orderByString += ', ';
				}

				const sortAlias = generateQueryAlias(
					table,
					queryCopy,
					`sort_${index}_${sortRecord.column}_${sortRecord.order}`,
				);

				let orderByColumn: Knex.Raw;

				const colParts = splitFieldPath(sortRecord.column);

				if (colParts.length > 1) {
					const [alias, ...rest] = colParts;
					const field = rest.join('.');
					const originalCollectionName = getCollectionFromAlias(alias!, aliasMap);
					dbQuery.select(getColumn(knex, alias!, field, sortAlias, schema, { originalCollectionName }));

					orderByString += `?? ${sortRecord.order}`;
					orderByColumn = getColumn(knex, alias!, field, false, schema, { originalCollectionName });
				} else {
					dbQuery.select(
						getColumn(knex, table, sortRecord.column, sortAlias, schema, { jsonReturnType: 'text' as const }),
					);

					orderByString += `?? ${sortRecord.order}`;
					orderByColumn = getColumn(knex, table, sortRecord.column, false, schema, { jsonReturnType: 'text' as const });
				}

				orderByFields.push(orderByColumn);
				innerQuerySortRecords.push({ alias: sortAlias, order: sortRecord.order, column: orderByColumn });
			});

			if (hasMultiRelationalSort) {
				dbQuery.rowNumber(
					knex.ref('directus_row_number').toQuery(),
					knex.raw(`partition by ${rowKeyColumns.map(() => '??').join(', ')} order by ${orderByString}`, [
						...rowKeyColumns.map((column) => `${table}.${column}`),
						...orderByFields,
					]),
				);

				// Start order by with directus_row_number. The directus_row_number is derived from a window function that
				// is ordered by the sort fields within every primary key partition. That ensures that the result with the
				// row number = 1 is the top-most row of every partition, according to the selected sort fields.
				// Since the only relevant result is the first row of this partition, adding the directus_row_number to the
				// order by here ensures that all rows with a directus_row_number = 1 show up first in the inner query result,
				// and are correctly truncated by the limit, but not earlier.
				orderByString = `?? asc, ${orderByString}`;
				orderByFields.unshift(knex.ref('directus_row_number'));
			}

			dbQuery.orderByRaw(orderByString, orderByFields);
		} else {
			sortRecords.map((sortRecord) => {
				const colParts = splitFieldPath(sortRecord.column);

				if (colParts.length > 1) {
					const [alias, ...rest] = colParts;
					const field = rest.join('.');

					sortRecord.column = getColumn(knex, alias!, field, false, schema, {
						originalCollectionName: getCollectionFromAlias(alias!, aliasMap),
					}) as any;
				} else {
					sortRecord.column = getColumn(knex, table, sortRecord.column, false, schema, {
						jsonReturnType: 'text' as const,
					}) as any;
				}
			});

			dbQuery.orderBy(sortRecords);
		}
	}

	if (!needsInnerQuery) return dbQuery;

	const innerCaseWhenAliasPrefix = generateQueryAlias(table, queryCopy, 'inner_case_when');

	if (hasCaseWhen) {
		/* If there are cases, we need to employ a trick in order to evaluate the case/when structure in the inner query,
		   while passing the result of the evaluation to the outer query. The case/when needs to be evaluated in the inner
		   query since only there all joined in tables, that might be required for the case/when, are available.

		   The problem is, that the resulting columns can not be directly selected in the inner query,
		   as a `SELECT DISTINCT` does not work for all datatypes in all vendors.

		   So instead of having an inner query which might look like this:

		   SELECT DISTINCT ...,
			 CASE WHEN <condition> THEN <actual-column> END AS <alias>

		   a group-by query is generated.

			 Another problem is that all not all rows with the same primary key are guaranteed to have the same value for
			 the columns with the case/when, so we to `or` those together, but counting the number of flags in a group by
			 operation. This way the flag is set to > 0 if any of the rows in the group allows access to the column.

		   The inner query only evaluates the condition and passes up or-ed flag, that is used in the wrapper query to select
		   the actual column:

		   SELECT ...,
			 COUNT (CASE WHEN <condition> THEN 1 END) AS <random-prefix>_<alias>
			 ...
			 GROUP BY <primary-key>

			Then, in the wrapper query there is no need to evaluate the condition again, but instead rely on the flag:

			SELECT ...,
			  CASE WHEN `inner`.<random-prefix>_<alias> > 0 THEN <actual-column> END AS <alias>
		 */

		const innerPreprocess = getInnerQueryColumnPreProcessor(
			knex,
			schema,
			table,
			cases,
			rules,
			aliasMap,
			innerCaseWhenAliasPrefix,
		);

		// To optimize the query we avoid having unnecessary columns in the inner query, that don't have a caseWhen, since
		// they are selected in the outer query directly
		dbQuery.select(fieldNodes.map(innerPreprocess).filter((x) => x !== null));

		// In addition to the regular columns select a flag that indicates if a user has access to o2m related field
		// based on the case/when of that field.
		dbQuery.select(o2mNodes.map(innerPreprocess).filter((x) => x !== null));

		const groupByFields = rowKeyColumns.map((column) => knex.raw('??.??', [table, column]));

		// For some DB vendors sort fields need to be included in the group by clause, otherwise this causes problems those DBs
		// since sort fields are selected in the inner query, and they expect all selected columns to be in
		// the group by clause or aggregated over.
		// For some DBs the field needs to be the actual raw column expression, since aliases are not available in the
		// group by clause.
		// Since the fields are expected to be the same for a single primary key it is safe to include them in the
		// group by without influencing the result.

		// This inclusion depends on the DB vendor, as such it is handled in a dialect specific helper.
		helpers.schema.addInnerSortFieldsToGroupBy(
			groupByFields,
			innerQuerySortRecords,
			(hasMultiRelationalSort || sortRecords?.some(({ column }) => column.includes('.'))) ?? false,
		);

		dbQuery.groupBy(groupByFields);
	}

	const [key, secondaryKey] = rowKeyColumns as [string, string | undefined];

	const wrapperQuery = from().innerJoin(knex.raw('??', dbQuery.as('inner')), function () {
		this.on(`${table}.${key}`, '=', `inner.${key}`);

		// Rows without a key are matched by their secondary key
		if (secondaryKey) {
			this.orOn(function () {
				this.on(`${table}.${secondaryKey}`, '=', `inner.${secondaryKey}`)
					.andOnNull(`${table}.${key}`)
					.andOnNull(`inner.${key}`);
			});
		}
	});

	if (!hasCaseWhen) {
		// No need for case/when in the wrapper query, just select the preprocessed columns
		wrapperQuery.select(fieldNodes.map((node) => preProcess(node)));
	} else {
		// This applies a simplified case/when construct in the wrapper query, that only looks at flag > 1

		// Distinguish between column with and without case/when and handle them differently
		const plainColumns = fieldNodes.filter((fieldNode) => !fieldNode.whenCase || fieldNode.whenCase.length === 0);
		const whenCaseColumns = fieldNodes.filter((fieldNode) => fieldNode.whenCase && fieldNode.whenCase.length > 0);

		// Select the plain columns
		wrapperQuery.select(plainColumns.map((node) => preProcess(node)));

		// Select the case/when columns based on the flag from the inner query
		wrapperQuery.select(
			whenCaseColumns.map((fieldNode) => {
				const alias = getNodeAlias(fieldNode);

				const innerAlias = `${innerCaseWhenAliasPrefix}_${alias}`;

				// Preprocess the column without the case/when, since that is applied in a simpler fashion in the select
				const column = preProcess({ ...fieldNode, whenCase: [] }, { noAlias: true });

				return knex.raw(`CASE WHEN ??.?? > 0 THEN ?? END as ??`, ['inner', innerAlias, column, alias]);
			}),
		);

		// Pass the flags of o2m fields up through the wrapper query
		wrapperQuery.select(
			o2mNodes
				.filter((node) => node.whenCase && node.whenCase.length > 0)
				.map((node) => {
					const alias = node.fieldKey;

					const innerAlias = `${innerCaseWhenAliasPrefix}_${alias}`;

					return knex.raw(`CASE WHEN ??.?? > 0 THEN 1 END as ??`, ['inner', innerAlias, alias]);
				}),
		);
	}

	if (sortRecords) {
		innerQuerySortRecords.map((innerQuerySortRecord) => {
			wrapperQuery.orderBy(`inner.${innerQuerySortRecord.alias}`, innerQuerySortRecord.order);
		});

		if (hasMultiRelationalSort) {
			wrapperQuery.where('inner.directus_row_number', '=', 1);
			applyLimit(knex, wrapperQuery, queryCopy.limit);
		}
	}

	return wrapperQuery;
}
