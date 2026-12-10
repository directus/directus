import { getRelationInfo } from '@directus/utils';
import { getA2ORelatedCollection, getUnionSchema } from '../../../../versioning/schema.js';
import type { Context } from '../../../types.js';
import type { AccessRule, CollectionKey } from '../types.js';

/**
 * Access rules of a versioned level with a shadow table. Its rows are the live items and their versions, which the
 * cases restrict to the ones the live collection and the shadow table grant access to respectively.
 *
 * - `selected`: rows without access to a selected field return it as null, so either side may grant it.
 * - `query`: fields of the level's own query are used on every row, so both sides have to grant them. The shadow side
 *   is required by `getFieldAccess`. The live side only is when the live items can be read at all, as their cases
 *   exclude them otherwise.
 *
 * `null` for levels that read the live collection only.
 */
export function getVersionedLevelRules(
	collection: CollectionKey,
	versioned: boolean,
	context: Context,
): { selected: AccessRule; query: AccessRule } | null {
	const shadow = versioned ? context.schema.versioning?.[collection]?.shadow?.collection : undefined;

	if (!shadow) return null;

	return { selected: { grantedBy: [collection, shadow] }, query: { optional: true } };
}

/**
 * Shadow table of the versions a filter reaches through the version reference of an m2o or a2o part: on versioned
 * levels, filters on these relations match the linked live item or the referenced version, see `rewriteField`. `null`
 * when the rows can't reference versions of the related collection, so only its live items are read.
 *
 * @param rows - Collection of the union schema the rows are read from, which the references are looked up on: the union
 *   collection of the versioned level, or the shadow table of versions the path already references
 * @param collection - Live collection of the rows
 * @param part - `<field>`, or `<field>:<collection>` for a2o relations
 */
export function getReferencedShadow(
	rows: CollectionKey,
	collection: CollectionKey,
	part: string,
	context: Context,
): CollectionKey | null {
	const [field, scope] = part.split(':') as [string, string | undefined];
	const versioning = context.schema.versioning ?? {};
	const reference = versioning[collection]?.references[field];

	if (!reference) return null;

	const unionRelations = getUnionSchema(context.schema).relations;
	const { relation, relationType, oppositeCollection } = getRelationInfo(unionRelations, rows, reference);

	let related: CollectionKey | null = null;

	if (scope) {
		if (relationType === 'a2o' && relation!.meta?.one_allowed_collections?.includes(scope)) {
			related = getA2ORelatedCollection(context.schema, relation!, scope);
		}
	} else if (getRelationInfo(unionRelations, rows, field).relationType === 'm2o') {
		related = oppositeCollection;
	}

	// a2o references in shadow tables resolve to the live collection, see `getA2ORelatedCollection`
	const isShadow = Object.values(versioning).some(({ shadow }) => shadow?.collection === related);

	return isShadow ? related : null;
}

/**
 * Shadow table that using a version system field of live rows of the collection reads: live items have the fields of
 * their published version, which is joined from the shadow table. Filters know `type` without it, as live items are
 * always `published`, see `rewriteLiveSystemFilter`.
 *
 * @param key - `<key>` of `directus_version.<key>`
 */
export function getPublishedVersionShadow(
	collection: CollectionKey,
	key: string | undefined,
	isFilter: boolean,
	context: Context,
): CollectionKey | null {
	if (key === undefined || (isFilter && key === 'type')) return null;

	return context.schema.versioning?.[collection]?.shadow?.collection ?? null;
}
