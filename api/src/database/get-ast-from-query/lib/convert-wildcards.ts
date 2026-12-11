import type { Query, Relation, SchemaOverview } from '@directus/types';
import { getRelation } from '@directus/utils';
import { VERSION_FIELD, VERSION_SYSTEM_FIELDS } from '../../../services/version-tables/constants.js';
import { extractFunctionName } from '../../../utils/extract-function-name.js';
import { parseFilterKey } from '../../../utils/parse-filter-key.js';
import { parseJsonFunction } from '../../helpers/fn/json/parse-function.js';
import { isRelationTraversable } from '../utils/is-relation-traversable.js';

export interface ConvertWildcardsOptions {
	collection: string;
	fields: string[];
	alias: Query['alias'];
	backlink: boolean | undefined;
	/**
	 * Expand wildcards to version system fields as well: `*` to `directus_version` (its id), `*.*` and
	 * `directus_version.*` to all of its keys
	 */
	versioned?: boolean | undefined;
}

export interface ConvertWildCardsContext {
	schema: SchemaOverview;
	parentRelation?: Relation;
}

export interface ConvertedWildcards {
	fields: string[];
	/** Fields a wildcard expanded to that weren't requested by name as well, see `FieldNode['implicit']` */
	implicit: Set<string>;
}

/**
 * Expand the wildcards of the fields to the fields of the collection. Doesn't check permissions: fields the user can't
 * read are dropped from the expansion by `validateAst`, which `implicit` tells which ones it may drop.
 */
export function convertWildcards(
	options: ConvertWildcardsOptions,
	context: ConvertWildCardsContext,
): ConvertedWildcards {
	const fields = [...options.fields];
	// Keeps keys with wildcards, `author.*` requests `author` by name even when `*.*` expands to it as well
	const explicit = new Set(options.fields);
	const expanded = new Set<string>();

	const fieldsInCollection = Object.keys(context.schema.collections[options.collection]!.fields);

	const traversableFields = fieldsInCollection.filter((fieldKey) => {
		const relation = getRelation(context.schema.relations, options.collection, fieldKey);

		if (!relation || (relation.collection === options.collection && relation.field === fieldKey)) {
			return true;
		}

		return isRelationTraversable(context.schema, options.collection, fieldKey, relation);
	});

	// Aliases of fields that don't exist or of json paths that can't be parsed are left out
	const aliases = Object.keys(options.alias ?? {}).filter((alias) => {
		const field = getAliasedField(options.alias![alias]!);
		return field !== null && traversableFields.includes(field);
	});

	const versionField = options.versioned ? [VERSION_FIELD] : [];

	const versionFields = options.versioned
		? Object.keys(VERSION_SYSTEM_FIELDS).map((key) => `${VERSION_FIELD}.${key}`)
		: [];

	const expandWith = (index: number, fieldKeys: string[]) => {
		for (const fieldKey of fieldKeys) {
			expanded.add(fieldKey);
		}

		fields.splice(index, 1, ...fieldKeys);
	};

	for (let index = 0; index < fields.length; index++) {
		const fieldKey = fields[index]!;

		if (fieldKey.includes('*') === false) continue;

		if (options.versioned && fieldKey === `${VERSION_FIELD}.*`) {
			expandWith(index, versionFields);
			continue;
		}

		if (fieldKey === '*') {
			expandWith(index, [...traversableFields, ...aliases, ...versionField]);
		}

		// Swap *.* case for *,<relational-field>.*,<another-relational>.*
		if (fieldKey.includes('.') && fieldKey.split('.')[0] === '*') {
			const parts = fieldKey.split('.');

			const relationalFields = traversableFields.filter((fieldKey) => {
				const relation = getRelation(context.schema.relations, options.collection, fieldKey);

				if (!relation) return false;
				if (options.backlink === false && relation === context.parentRelation) return false;

				return isRelationTraversable(context.schema, options.collection, fieldKey, relation);
			});

			const nonRelationalFields = traversableFields.filter((fieldKey) => relationalFields.includes(fieldKey) === false);

			const relationalExpansions = relationalFields.map(
				(relationalField) => `${relationalField}.${parts.slice(1).join('.')}`,
			);

			const aliasFields = aliases.map((alias) => {
				const name = options.alias![alias]!;

				if (relationalFields.includes(name)) {
					return `${alias}.${parts.slice(1).join('.')}`;
				}

				return alias;
			});

			expandWith(index, [...relationalExpansions, ...nonRelationalFields, ...aliasFields, ...versionFields]);
		}
	}

	const implicit = new Set([...expanded].filter((fieldKey) => !explicit.has(fieldKey)));

	return { fields, implicit };
}

/**
 * Field of the collection the value of an alias reads, f.e. `date` for `year(date)`
 */
function getAliasedField(aliasValue: string): string | null {
	if (extractFunctionName(aliasValue) === 'json') {
		try {
			return parseJsonFunction(aliasValue).field;
		} catch {
			return null;
		}
	}

	return parseFilterKey(aliasValue).fieldName;
}
