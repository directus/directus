import type { Accountability, PermissionsAction, PrimaryKey } from '@directus/types';
import { toBoolean } from '@directus/utils';
import { buildFlagsNode } from '../../../../database/build-ast/build-flags-node.js';
import { getAllowedFields } from '../../../../database/build-ast/utils/get-allowed-fields.js';
import { planRead } from '../../../../database/plan-read/plan-read.js';
import { renderStatement } from '../../../../database/render-read/render-statement.js';
import type { Context } from '../../../types.js';
import { fetchRules } from '../../fetch-rules/fetch-rules.js';

export interface ValidateItemAccessOptions {
	accountability: Accountability;
	action: PermissionsAction;
	collection: string;
	primaryKeys?: PrimaryKey[]; // Optional for singletons
	fields?: string[];
	returnAllowedRootFields?: boolean;
}

export interface ValidateItemAccessOptionsWithRootFields extends ValidateItemAccessOptions {
	returnAllowedRootFields: true;
}

export interface ValidateItemAccessResult {
	accessAllowed: boolean;
	allowedRootFields?: string[];
}

export interface ValidateItemAccessResultWithRootFields extends ValidateItemAccessResult {
	allowedRootFields: string[];
}

export async function validateItemAccess(
	options: ValidateItemAccessOptionsWithRootFields,
	context: Context,
): Promise<ValidateItemAccessResultWithRootFields>;

export async function validateItemAccess(
	options: ValidateItemAccessOptions,
	context: Context,
): Promise<ValidateItemAccessResult>;

export async function validateItemAccess(
	options: ValidateItemAccessOptions | ValidateItemAccessOptionsWithRootFields,
	context: Context,
): Promise<ValidateItemAccessResult | ValidateItemAccessResultWithRootFields> {
	const collectionInfo = context.schema.collections[options.collection];
	const primaryKeyField = collectionInfo?.primary;

	if (!primaryKeyField) {
		throw new Error(`Cannot find primary key for collection "${options.collection}"`);
	}

	const isSingleton = collectionInfo?.singleton === true;

	// Dedupe keys so the count comparison below isn't thrown off by duplicates
	const primaryKeys = options.primaryKeys ? [...new Set(options.primaryKeys)] : undefined;
	const hasPrimaryKeys = primaryKeys && primaryKeys.length > 0;

	// For non-singletons, we must have PKs to validate against
	if (!isSingleton && !hasPrimaryKeys) {
		return { accessAllowed: false };
	}

	// When we're looking up access to specific items, we have to read them from the database to
	// make sure you are allowed to access them.

	const rules = await fetchRules({ accountability: options.accountability, action: options.action }, context);

	// The build reads `rules.read`, so put the action's rules there
	const ctx = { schema: context.schema, rules: rules && { read: rules[options.action] } };

	const input = {
		collection: options.collection,
		fields: options.fields ?? [],
		// Needs no access to the primary key
		systemQuery: hasPrimaryKeys ? { filter: { [primaryKeyField]: { _in: primaryKeys! } } } : null,
		limit: isSingleton && !hasPrimaryKeys ? 1 : primaryKeys!.length,
	};

	let node = buildFlagsNode(input, ctx);
	let hasItemRules = false;
	let permissionedFields: string[] = [];

	if (options.returnAllowedRootFields) {
		const schemaFields = Object.keys(collectionInfo.fields);
		const allowedFields = getAllowedFields(ctx, options.collection);

		permissionedFields = !allowedFields || allowedFields.has('*') ? schemaFields : [...allowedFields];

		hasItemRules = (ctx.rules?.read.get(options.collection) ?? []).some(
			(permission) => permission.permissions && Object.keys(permission.permissions).length > 0,
		);

		// Request every allowed field so each item returns the ones it allows
		if (hasItemRules) node = buildFlagsNode({ ...input, fields: permissionedFields }, ctx);
	}

	const { statement } = planRead(node, { flagsOnly: true }).root;

	const items: Record<string, unknown>[] = await renderStatement(
		statement,
		{ keys: [], pagination: null },
		{ knex: context.knex, schema: context.schema },
	);

	const expectedCount = isSingleton && !hasPrimaryKeys ? 1 : primaryKeys!.length;
	const hasAccess = items && items.length === expectedCount;

	if (!hasAccess) {
		if (options.returnAllowedRootFields) {
			return { accessAllowed: false, allowedRootFields: [] };
		}

		return { accessAllowed: false };
	}

	let accessAllowed = true;

	// If specific fields were requested, verify they are all accessible
	if (options.fields) {
		accessAllowed = items.every((item) => options.fields!.every((field) => toBoolean(item[field])));
	}

	// If returnAllowedRootFields, return intersection of allowed fields across all items
	if (options.returnAllowedRootFields) {
		// If there are no item-level rules, return the permissioned fields directly
		if (!hasItemRules) {
			return {
				accessAllowed,
				allowedRootFields: permissionedFields,
			};
		}

		const allowedRootFields =
			items.length > 0 ? Object.keys(items[0]!).filter((field) => items.every((item) => item[field] === 1)) : [];

		return {
			accessAllowed,
			allowedRootFields,
		};
	}

	return { accessAllowed };
}
