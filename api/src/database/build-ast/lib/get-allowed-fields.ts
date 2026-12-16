import type { Rules } from '../../../permissions/modules/fetch-rules/fetch-rules.js';
import type { BuildContext } from '../build-ast.js';

const cache = new WeakMap<Rules<'read'>, Map<string, ReadonlySet<string>>>();

/**
 * The fields the read rules allow on a collection, in rule order, like `fetchAllowedFields`; it may hold `*`. `null`
 * means full access, and an empty set means the collection has no rules.
 */
export function getAllowedFields(ctx: BuildContext, collection: string): ReadonlySet<string> | null {
	if (ctx.rules === null) return null;

	let byCollection = cache.get(ctx.rules);

	if (!byCollection) {
		byCollection = new Map();
		cache.set(ctx.rules, byCollection);
	}

	let allowed = byCollection.get(collection);

	if (!allowed) {
		const schemaFields = ctx.schema.collections[collection]?.fields ?? {};
		const fields = new Set<string>();

		for (const permission of ctx.rules.read.get(collection) ?? []) {
			for (const field of permission.fields ?? []) {
				if (field === '*' || field in schemaFields) fields.add(field);
			}
		}

		allowed = fields;
		byCollection.set(collection, allowed);
	}

	return allowed;
}
