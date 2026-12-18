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
 * Checks that an a2o scope is one of the field's allowed collections.
 */
export function assertScopeAllowed({ relation, collection, nodePath }: AssertScopeAllowedOptions): void {
	if (!relation.meta?.one_allowed_collections?.includes(collection)) {
		throw createCollectionForbiddenError(nodePath, collection);
	}
}
