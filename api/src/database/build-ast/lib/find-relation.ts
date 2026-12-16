import type { Relation, SchemaOverview } from '@directus/types';

const lookups = new WeakMap<Relation[], Map<string, Map<string, Relation>>>();

/**
 * Finds a field's relation from either side, first match in array order, like `getRelation` from `@directus/utils`.
 * The lookup is built once per relations array instead of scanning on every call. It's keyed on the array rather than
 * the schema because `getSchema` replaces the schema's `relations` after reading them.
 */
export function findRelation(schema: SchemaOverview, collection: string, field: string): Relation | undefined {
	let lookup = lookups.get(schema.relations);

	if (!lookup) {
		lookup = buildLookup(schema.relations);
		lookups.set(schema.relations, lookup);
	}

	return lookup.get(collection)?.get(field);
}

function buildLookup(relations: Relation[]): Map<string, Map<string, Relation>> {
	const lookup = new Map<string, Map<string, Relation>>();

	const add = (collection: string, field: string, relation: Relation) => {
		let fields = lookup.get(collection);

		if (!fields) {
			fields = new Map();
			lookup.set(collection, fields);
		}

		if (!fields.has(field)) fields.set(field, relation);
	};

	for (const relation of relations) {
		add(relation.collection, relation.field, relation);

		if (relation.related_collection && relation.meta?.one_field) {
			add(relation.related_collection, relation.meta.one_field, relation);
		}
	}

	return lookup;
}
