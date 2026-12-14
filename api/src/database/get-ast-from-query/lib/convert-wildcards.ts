import type { Query, Relation, SchemaOverview } from '@directus/types';
import { getRelation } from '@directus/utils';
import type { Access } from '../../../services/items.js';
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
	access: Access;
}

const VERSION_FIELDS = Object.keys(VERSION_SYSTEM_FIELDS).map((key) => `${VERSION_FIELD}.${key}`);

/**
 * Expands wildcard fields into the readable fields of a collection. Explicitly requested fields are preserved without
 * permission checks (handled by validateAst), and nested wildcards (e.g. `author.*`) are left for the related collection to expand.
 *
 * @param options The collection, requested fields and query options (`alias`, `backlink` and `versioned`)
 * @param context The schema, read permissions and relation through which the collection was reached
 * @returns The expanded fields.
 *
 * @example `*` expands to all readable fields and their aliases.
 * @example `*.*` expands to readable relations with nested wildcards, e.g. `author.*`.
 * @example `*.*.*` expands to `author.*.*` and other readable relations.
 *
 */
export function convertWildcards(options: ConvertWildcardsOptions, context: ConvertWildCardsContext): string[] {
	const { collection, backlink, versioned } = options;
	const { schema } = context;

	const fieldsInCollection = Object.keys(schema.collections[collection]!.fields);
	const rules = context.access?.get(collection)?.read ?? [];

	const canReadAll = context.access === null || rules.some((rule) => rule.fields.has('*'));

	const readableFields = canReadAll
		? fieldsInCollection
		: fieldsInCollection.filter((field) => rules.some((rule) => rule.fields.has(field)));

	if (options.fields.some((field) => field.includes('*')) === false) return [...options.fields];

	// Fields `*` expands to, and the relations among them `*.*` nests into
	const wildcardFields: string[] = [];
	const nestableRelations = new Set<string>();

	for (const field of readableFields) {
		const relation = getRelation(schema.relations, collection, field);

		if (!relation) {
			wildcardFields.push(field);
			continue;
		}

		const isTraversable = isRelationTraversable(schema, collection, field, relation);

		// An m2o is a column of the collection as well, so its foreign key stays when its related collection is gone
		const isForeignKey = relation.collection === collection && relation.field === field;

		if (isTraversable || isForeignKey) {
			wildcardFields.push(field);
		}

		const skipBacklink = backlink === false && relation === context.parentRelation;

		if (isTraversable && !skipBacklink) {
			nestableRelations.add(field);
		}
	}

	// Aliases of fields that can't be read or don't exist, or of json paths that can't be parsed, are left out
	const aliases = Object.entries(options.alias ?? {}).filter(([, value]) => {
		const field = extractFieldName(value);
		return field !== null && wildcardFields.includes(field);
	});

	const expandLevel = () => [...wildcardFields, ...aliases.map(([key]) => key), ...(versioned ? [VERSION_FIELD] : [])];

	const expandNested = (rest: string) => [
		...wildcardFields.filter((field) => nestableRelations.has(field)).map((field) => `${field}.${rest}`),
		...wildcardFields.filter((field) => !nestableRelations.has(field)),
		...aliases.map(([key, value]) => (nestableRelations.has(value) ? `${key}.${rest}` : key)),
		...(versioned ? VERSION_FIELDS : []),
	];

	return options.fields.flatMap((field) => {
		if (field === '*') return expandLevel();

		// `*.<rest>` passes `<rest>` on to every relation, e.g. `*.*.*` becomes `author.*.*`
		if (field.startsWith('*.')) return expandNested(field.slice('*.'.length));

		if (versioned && field === `${VERSION_FIELD}.*`) return VERSION_FIELDS;

		return [field];
	});
}

/**
 * Extract the collection field an alias reads.
 *
 *  @example `title` → `title`
 * @example `year(date)` → `date`
 * @example `json(metadata, color)` → `metadata`
 *
 * @param value The alias value: a field or a function call on a field
 * @returns The collection field, or `null` if a `json()` expression can't be parsed
 */
function extractFieldName(value: string): string | null {
	if (extractFunctionName(value) === 'json') {
		try {
			return parseJsonFunction(value).field;
		} catch {
			return null;
		}
	}

	return parseFilterKey(value).fieldName;
}
