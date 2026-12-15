import { NUMERIC_TYPES } from '@directus/constants';
import type { FieldOverview, NumericType, SchemaOverview } from '@directus/types';
import { isIn, isValidUuid, parseNumericString } from '@directus/utils';
import type { Knex } from 'knex';
import type { ActionRules } from '../../../../permissions/types.js';
import { getCases } from '../../../../permissions/utils/get-cases.js';
import { VERSION_SYSTEM_FIELDS } from '../../../../services/version-tables/constants.js';
import type { AliasMap } from '../../../../utils/get-column-path.js';
import { findUnionCollection } from '../../../../versioning/schema.js';
import { getHelpers } from '../../../helpers/index.js';
import { applyFilter } from './filter/index.js';

/** Rows of the search with the permissions of one collection, live or version rows of a union collection */
type SearchScope = {
	permissionsCollection: string;
	versionType: '=' | '<>' | null;
};

export function applySearch(
	knex: Knex,
	schema: SchemaOverview,
	dbQuery: Knex.QueryBuilder,
	searchQuery: string,
	collection: string,
	aliasMap: AliasMap,
	rules: ActionRules | null,
) {
	const { number: numberHelper } = getHelpers(knex);

	const [liveCollection, collectionVersioning] = findUnionCollection(schema, collection) ?? [collection, null];

	// The union collection has no permissions of its own: live items are read with the ones of their collection,
	// versions with the ones of the shadow table, matching the cases of the level
	const scopes: SearchScope[] = collectionVersioning
		? [
				{ permissionsCollection: liveCollection, versionType: '=' },
				...(collectionVersioning.shadow
					? [{ permissionsCollection: collectionVersioning.shadow.collection, versionType: '<>' as const }]
					: []),
			]
		: [{ permissionsCollection: collection, versionType: null }];

	// Only the fields of the live collection are searched, not the version fields of a union collection
	const searchableFields = Object.entries(schema.collections[liveCollection]!.fields).filter(
		([_name, field]) => field.searchable !== false && field.special.includes('conceal') !== true,
	);

	dbQuery.andWhere(function (queryBuilder) {
		let needsFallbackCondition = true;

		for (const scope of scopes) {
			const scopeRules = rules?.get(scope.permissionsCollection) ?? [];
			const { cases, caseMap } = getCases(scopeRules, []);
			const allowedFields = new Set(scopeRules.flatMap(({ fields }) => [...fields]));

			// Add field restrictions if non-admin and "everything" is not allowed
			const fields = searchableFields
				.filter(([name]) => cases.length === 0 || allowedFields.has('*') || allowedFields.has(name))
				.map(([name, field]) => [name, getFieldType(field)] as const)
				.filter((entry): entry is [string, 'string' | 'numeric' | 'uuid'] => entry[1] !== null);

			if (fields.length === 0) continue;

			needsFallbackCondition = false;

			const addFieldConditions = (builder: Knex.QueryBuilder) => {
				for (const [name, fieldType] of fields) {
					// only account for when cases when full access is not given
					const whenCases = allowedFields.has('*') ? [] : (caseMap[name] ?? []).map((caseIndex) => cases[caseIndex]!);

					if (cases.length !== 0 && whenCases.length !== 0) {
						builder.orWhere((subQuery) => {
							addSearchCondition(subQuery, name, fieldType, 'and');

							applyFilter(knex, schema, subQuery, { _or: whenCases }, collection, aliasMap, cases, rules);
						});
					} else {
						addSearchCondition(builder, name, fieldType, 'or');
					}
				}
			};

			if (scope.versionType === null) {
				addFieldConditions(queryBuilder);
			} else {
				const versionType = scope.versionType;

				queryBuilder.orWhere((subQuery) => {
					subQuery.where(`${collection}.${VERSION_SYSTEM_FIELDS.type}`, versionType, 'published');
					subQuery.andWhere(addFieldConditions);
				});
			}
		}

		if (needsFallbackCondition) {
			queryBuilder.orWhereRaw('1 = 0');
		}
	});

	function addSearchCondition(
		queryBuilder: Knex.QueryBuilder,
		name: string,
		fieldType: 'string' | 'numeric' | 'uuid',
		logical: 'and' | 'or',
	) {
		if (fieldType === null) {
			return;
		}

		if (fieldType === 'string') {
			queryBuilder[logical].whereRaw(`LOWER(??) LIKE ?`, [`${collection}.${name}`, `%${searchQuery.toLowerCase()}%`]);
		} else if (fieldType === 'numeric') {
			numberHelper.addSearchCondition(queryBuilder, collection, name, parseNumericString(searchQuery)!, logical);
		} else if (fieldType === 'uuid') {
			queryBuilder[logical].where({ [`${collection}.${name}`]: searchQuery });
		}
	}

	function getFieldType(field: FieldOverview): null | 'string' | 'numeric' | 'uuid' {
		if (['text', 'string'].includes(field.type)) {
			return 'string';
		}

		if (isNumericField(field)) {
			const number = parseNumericString(searchQuery);

			if (number === null) {
				return null;
			}

			if (numberHelper.isNumberValid(number, field)) {
				return 'numeric';
			}
		}

		if (field.type === 'uuid' && isValidUuid(searchQuery)) {
			return 'uuid';
		}

		return null;
	}
}

function isNumericField(field: FieldOverview): field is FieldOverview & { type: NumericType } {
	return isIn(field.type, NUMERIC_TYPES);
}
