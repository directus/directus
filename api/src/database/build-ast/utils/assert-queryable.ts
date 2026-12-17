import { CollectionInactiveError } from '@directus/errors';
import { isCollectionActive } from '@directus/utils';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../../permissions/utils/create-error.js';
import type { BuildContext } from '../build-ast.js';
import { getAllowedFields } from './get-allowed-fields.js';

export interface AssertQueryableOptions {
	/** The collection to check, always checked, even when `field` is given */
	collection: string;
	/** A field of `collection` to check after the collection */
	field?: string;
	/** Dotted path in the query where `collection` or `field` is used, shown as "Queried in" in errors; `''` is root */
	nodePath: string;
}

/**
 * Checks that `collection`, and `field` when given, can be used in the query, in this
 * order:
 *
 * 1. The collection must exist and have read rules.
 * 2. The collection must be active.
 * 3. The field must exist and the read rules must allow it.
 *
 * `null` rules mean full access, only existence and status are checked.
 */
export function assertQueryable({ collection, field, nodePath }: AssertQueryableOptions, ctx: BuildContext): void {
	const collectionOverview = ctx.schema.collections[collection];

	if (!collectionOverview || (ctx.rules && !ctx.rules.read.has(collection))) {
		throw createCollectionForbiddenError(nodePath, collection);
	}

	if (!isCollectionActive(collectionOverview)) {
		throw new CollectionInactiveError({ collection });
	}

	if (field === undefined) return;

	const allowed = getAllowedFields(ctx, collection);

	if (!collectionOverview.fields[field] || (allowed && !allowed.has('*') && !allowed.has(field))) {
		throw createFieldsForbiddenError(nodePath, collection, [field]);
	}
}
