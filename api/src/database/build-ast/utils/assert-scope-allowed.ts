import type { Relation } from '@directus/types';
import { createCollectionForbiddenError } from '../../../permissions/utils/create-error.js';

export interface AssertScopeAllowedOptions {
	/** The a2o relation the scope goes through */
	relation: Relation;
	/** The collection the query scopes the a2o field to */
	collection: string;
	/** Dotted path of the scope in the query (`<field>:<collection>`), shown as "Queried in" in the error */
	nodePath: string;
}

/**
 * Checks that an a2o scope is one of the field's allowed collections. Any other collection can't be reached through the
 * field, so it's Forbidden like a missing one. Callers check this before the collection itself, so a collection outside
 * the allowed ones never reveals whether it's readable or inactive.
 */
export function assertScopeAllowed({ relation, collection, nodePath }: AssertScopeAllowedOptions): void {
	if (!relation.meta?.one_allowed_collections?.includes(collection)) {
		throw createCollectionForbiddenError(nodePath, collection);
	}
}
