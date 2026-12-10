import type { Accountability, Query, Relation, SchemaOverview } from '@directus/types';
import { getRelation } from '@directus/utils';
import type { Knex } from 'knex';
import { cloneDeep } from 'lodash-es';
import { fetchAllowedFields } from '../../../permissions/modules/fetch-allowed-fields/fetch-allowed-fields.js';
import { VERSION_FIELD, VERSION_SYSTEM_FIELDS } from '../../../services/version-tables/constants.js';
import { extractFunctionName } from '../../../utils/extract-function-name.js';
import { parseFilterKey } from '../../../utils/parse-filter-key.js';
import { parseJsonFunction } from '../../helpers/fn/json/parse-function.js';
import { isRelationTraversable } from '../utils/is-relation-traversable.js';

export interface ConvertWildcardsOptions {
	collection: string;
	fields: string[];
	alias: Query['alias'];
	accountability: Accountability | null;
	backlink: boolean | undefined;
	/**
	 * Expand wildcards to version system fields as well: `*` to `directus_version` (its id), `*.*` and
	 * `directus_version.*` to all of its keys
	 */
	versioned?: boolean | undefined;
}

export interface ConvertWildCardsContext {
	schema: SchemaOverview;
	knex: Knex;
	parentRelation?: Relation;
}

export async function convertWildcards(options: ConvertWildcardsOptions, context: ConvertWildCardsContext) {
	const fields = cloneDeep(options.fields);

	const fieldsInCollection = Object.entries(context.schema.collections[options.collection]!.fields).map(
		([name]) => name,
	);

	let allowedFields: string[] | null = fieldsInCollection;

	if (options.accountability && options.accountability.admin === false) {
		allowedFields = await fetchAllowedFields(
			{
				collection: options.collection,
				action: 'read',
				accountability: options.accountability,
				versioned: options.versioned,
			},
			context,
		);
	}

	if (!allowedFields || allowedFields.length === 0) return [];

	// In case of full read permissions
	if (allowedFields.includes('*')) allowedFields = fieldsInCollection;

	allowedFields = allowedFields.filter((fieldKey) => {
		const relation = getRelation(context.schema.relations, options.collection, fieldKey);

		if (!relation || (relation.collection === options.collection && relation.field === fieldKey)) {
			return true;
		}

		return isRelationTraversable(context.schema, options.collection, fieldKey, relation);
	});

	const versionIdField = options.versioned ? [VERSION_FIELD] : [];

	const versionFields = options.versioned
		? Object.keys(VERSION_SYSTEM_FIELDS).map((key) => `${VERSION_FIELD}.${key}`)
		: [];

	for (let index = 0; index < fields.length; index++) {
		const fieldKey = fields[index]!;

		if (fieldKey.includes('*') === false) continue;

		if (options.versioned && fieldKey === `${VERSION_FIELD}.*`) {
			fields.splice(index, 1, ...versionFields);
			continue;
		}

		if (fieldKey === '*') {
			const aliases = Object.keys(options.alias ?? {});

			// Set to all fields in collection
			if (allowedFields.includes('*')) {
				fields.splice(index, 1, ...fieldsInCollection, ...aliases, ...versionIdField);
			} else {
				// Set to all allowed fields
				const allowedAliases = aliases.filter((fieldKey) => {
					const aliasValue = options.alias![fieldKey]!;

					if (extractFunctionName(aliasValue) === 'json') {
						try {
							const { field } = parseJsonFunction(aliasValue);
							return allowedFields.includes(field);
						} catch {
							return false;
						}
					}

					const { fieldName } = parseFilterKey(aliasValue);
					return allowedFields.includes(fieldName);
				});

				fields.splice(index, 1, ...allowedFields, ...allowedAliases, ...versionIdField);
			}
		}

		// Swap *.* case for *,<relational-field>.*,<another-relational>.*
		if (fieldKey.includes('.') && fieldKey.split('.')[0] === '*') {
			const parts = fieldKey.split('.');

			let relationalFields: string[] = [];

			if (allowedFields.includes('*')) {
				relationalFields = context.schema.relations.reduce<string[]>((acc, relation) => {
					if (relation.collection === options.collection && !acc.includes(relation.field)) {
						acc.push(relation.field);
					}

					if (relation.related_collection === options.collection && !acc.includes(relation.meta!.one_field!)) {
						acc.push(relation.meta!.one_field!);
					}

					return acc;
				}, []);
			} else {
				relationalFields = allowedFields.filter(
					(fieldKey) => getRelation(context.schema.relations, options.collection, fieldKey) !== undefined,
				);
			}

			relationalFields = relationalFields.filter((relationField) => {
				const relation = getRelation(context.schema.relations, options.collection, relationField);

				if (options.backlink === false && relation === context.parentRelation) return false;

				return isRelationTraversable(context.schema, options.collection, relationField, relation);
			});

			const nonRelationalFields = allowedFields.filter((fieldKey) => relationalFields.includes(fieldKey) === false);

			const aliasFields = Object.keys(options.alias ?? {}).map((fieldKey) => {
				const name = options.alias![fieldKey];

				if (relationalFields.includes(name!)) {
					return `${fieldKey}.${parts.slice(1).join('.')}`;
				}

				return fieldKey;
			});

			fields.splice(
				index,
				1,
				...[
					...relationalFields.map((relationalField) => {
						return `${relationalField}.${parts.slice(1).join('.')}`;
					}),
					...nonRelationalFields,
					...aliasFields,
					...versionFields,
				],
			);
		}
	}

	return fields;
}
