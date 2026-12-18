import type { Relation, RelationMeta } from '@directus/types';
import { getRelationType } from './get-relation-type.js';
import { getRelation } from './get-relation.js';

export type RelationInfo = {
	relation: Relation | null;
	relationType: 'o2m' | 'm2o' | 'a2o' | 'o2a' | null;
	oppositeCollection: string | null;
};

/**
 * Whether the field is an implicit reverse relation, `$FOLLOW(collection, field)` for o2m and o2a relations, which can be
 * used in filters. The older `$FOLLOW(collection, field, collectionField)` form names the a2o's collection field.
 */
export function isImplicitRelation(field: string): boolean {
	return field.startsWith('$FOLLOW(') && field.endsWith(')');
}

function checkImplicitRelation(field: string) {
	if (isImplicitRelation(field)) {
		return field.slice(8, -1).split(',');
	}

	return null;
}

export function getRelationInfo(
	relations: Relation[],
	collection: string | undefined,
	field: string | undefined,
): RelationInfo {
	if (!collection || !field) return { relation: null, relationType: null, oppositeCollection: null };

	if (isImplicitRelation(field) && field.length > 500) {
		throw new Error(`Implicit $FOLLOW statement is too big to parse. Got: "${field.substring(500)}..."`);
	}

	const implicitRelation = checkImplicitRelation(field);

	if (implicitRelation) {
		if (implicitRelation[2] === undefined) {
			const m2oCollection = implicitRelation[0]!.trim();
			const m2oField = implicitRelation[1]!.trim();

			// an a2o field is followed like an o2a, with the collection field its relation names
			const a2o = relations.find(
				(relation) =>
					relation.collection === m2oCollection &&
					relation.field === m2oField &&
					relation.meta?.one_allowed_collections &&
					relation.meta.one_collection_field,
			);

			const relation: Relation = {
				collection: m2oCollection,
				field: m2oField,
				related_collection: collection,
				schema: null,
				meta: a2o ? ({ one_collection_field: a2o.meta!.one_collection_field } as RelationMeta) : null,
			};

			return { relation, relationType: a2o ? 'o2a' : 'o2m', oppositeCollection: m2oCollection };
		} else {
			const [a2oCollection, a2oItemField, a2oCollectionField] = implicitRelation;

			const relation: Relation = {
				collection: a2oCollection!.trim(),
				field: a2oItemField!.trim(),
				related_collection: collection,
				schema: null,
				meta: {
					one_collection_field: a2oCollectionField.trim(),
				} as RelationMeta,
			};

			return { relation, relationType: 'o2a', oppositeCollection: a2oCollection!.trim() };
		}
	}

	const relation = getRelation(relations, collection, field) ?? null;
	const relationType = relation ? getRelationType({ relation, collection, field, useA2O: true }) : null;
	let oppositeCollection: string | null = null;

	if (relationType === 'o2m') {
		oppositeCollection = relation?.collection ?? null;
	} else if (relationType === 'a2o' || relationType === 'm2o') {
		oppositeCollection = relation?.related_collection ?? null;
	}

	return { relation, relationType, oppositeCollection };
}
