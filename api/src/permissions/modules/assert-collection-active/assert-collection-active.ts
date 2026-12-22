import { CollectionInactiveError } from '@directus/errors';
import type { Accountability, PermissionsAction, SchemaOverview } from '@directus/types';
import { isCollectionActive } from '@directus/utils';
import { isAdmin } from '../../../utils/is-admin.js';
import { getCollectionFromSchema } from '../../../utils/schema/get-collection-from-schema.js';
import type { Context } from '../../types.js';
import { createCollectionForbiddenError } from '../../utils/create-error.js';
import type { Rules } from '../fetch-rules/fetch-rules.js';
import { validateCollectionAccess } from '../validate-access/lib/validate-collection-access.js';

export interface AssertCollectionActiveOptions {
	accountability: Accountability | null;
	action: PermissionsAction;
	collection: string;
}

/**
 * Check whether the given collection is active, and throw if it isn't.
 */
export async function assertCollectionActive(options: AssertCollectionActiveOptions, context: Context): Promise<void> {
	const { accountability, collection, action } = options;

	const collectionOverview = getCollectionFromSchema(context.schema, collection);

	if (isCollectionActive(collectionOverview)) return;

	if (isAdmin(accountability) === false) {
		const hasAccess = await validateCollectionAccess({ accountability, collection, action }, context);

		if (!hasAccess) {
			throw createCollectionForbiddenError('', collection);
		}
	}

	throw new CollectionInactiveError({ collection });
}

export interface AssertCollectionActiveWithRulesOptions {
	collection: string;
	rules: Rules<'read'> | null;
}

/**
 * Like `assertCollectionActive`, for callers that already have the read rules, so the access check needs no query.
 * `null` rules mean full access.
 */
export function assertCollectionActiveWithRules(
	{ collection, rules }: AssertCollectionActiveWithRulesOptions,
	{ schema }: { schema: SchemaOverview },
): void {
	if (isCollectionActive(getCollectionFromSchema(schema, collection))) return;

	if (rules && !rules.read.has(collection)) {
		throw createCollectionForbiddenError('', collection);
	}

	throw new CollectionInactiveError({ collection });
}
