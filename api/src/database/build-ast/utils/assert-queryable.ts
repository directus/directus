import { CollectionInactiveError } from '@directus/errors';
import { isCollectionActive } from '@directus/utils';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../../permissions/utils/create-error.js';
import type { BuildContext } from '../build-ast.js';

export interface AssertQueryableOptions {
	/** The collection to check */
	collection: string;
	/** A field of `collection` to check */
	field?: string | undefined;
	/** Dotted path in the query where `collection` or `field` is used, shown as "Queried in" in errors; `''` is root */
	nodePath: string;
}

/**
 * Checks that `collection`, and `field` when given, can be used in the query: the collection exists, has read rules and
 * is active, and the field exists and is allowed by the read rules. `null` rules mean full access, only existence and
 * status are checked.
 */
export function assertQueryable({ collection, field, nodePath }: AssertQueryableOptions, ctx: BuildContext): void {
	const collectionOverview = ctx.schema.collections[collection];
	const collectionRules = ctx.rules?.read.get(collection);

	if (!collectionOverview || (ctx.rules && !collectionRules)) {
		throw createCollectionForbiddenError(nodePath, collection);
	}

	if (!isCollectionActive(collectionOverview)) {
		throw new CollectionInactiveError({ collection });
	}

	if (field === undefined) return;

	const allowedFields = collectionRules ? collectionRules.allowedFields : null;

	if (!collectionOverview.fields[field] || (allowedFields && !allowedFields.has(field))) {
		throw createFieldsForbiddenError(nodePath, collection, [field]);
	}
}
