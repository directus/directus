import type { Accountability, PermissionsAction, PrimaryKey } from '@directus/types';
import { toBoolean } from '@directus/utils';
import { fetchPermittedAstRootFields } from '../../../../database/run-ast/modules/fetch-permitted-ast-root-fields.js';
import type { AST } from '../../../../types/index.js';
import { fetchRules } from '../../../lib/fetch-rules.js';
import type { ActionRules, Context } from '../../../types.js';
import { getAllowedFields } from '../../fetch-allowed-fields/fetch-allowed-fields.js';
import { injectCases } from '../../validate-ast/lib/inject-cases.js';
import { validateAst } from '../../validate-ast/validate-ast.js';

export interface ValidateItemAccessOptions<A extends PermissionsAction = PermissionsAction> {
	accountability: Accountability;
	action: A;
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

export async function validateItemAccess<A extends PermissionsAction>(
	options: ValidateItemAccessOptions<A>,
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

	const ast: AST = {
		type: 'root',
		name: options.collection,
		query: { limit: isSingleton && !hasPrimaryKeys ? 1 : primaryKeys!.length },
		// Act as if every field was a "normal" field
		children:
			options.fields?.map((field) => ({ type: 'field', name: field, fieldKey: field, whenCase: [], alias: false })) ??
			[],
		cases: [],
		versioned: false,
	};

	const access = await fetchRules(
		{ accountability: options.accountability, action: options.action, resolveDynamicVariables: true },
		context,
	);

	validateAst(ast, { action: options.action }, { schema: context.schema, access });

	// Inject the filter after the permissions have been processed, as to not require access to the primary key
	// Skip adding filter for singletons without explicit PKs
	if (hasPrimaryKeys) {
		ast.query.filter = {
			[primaryKeyField]: {
				_in: primaryKeys!,
			},
		};
	}

	// Rules of related collections apply to `_some` and `_none` conditions of the cases
	const rules: ActionRules | null = access ? access[options.action] : null;

	let hasItemRules;
	let permissionedFields;

	// Inject the root fields after the permissions have been processed, as to not require access to all collection fields
	if (options.returnAllowedRootFields) {
		const collectionRules = rules?.get(options.collection) ?? [];
		const ruleFields = collectionRules.flatMap(({ fields }) => [...fields]);
		const allowedFields = rules ? getAllowedFields(ruleFields, options.collection, context.schema) : ['*'];

		const schemaFields = Object.keys(context.schema.collections[options.collection]!.fields);
		const hasWildcard = allowedFields.includes('*');
		permissionedFields = hasWildcard ? schemaFields : allowedFields;

		// Only inject cases if there are item-level permission rules
		hasItemRules = collectionRules.some(({ permissions }) => Object.keys(permissions ?? {}).length > 0);

		if (rules && hasItemRules) {
			// Create children only for fields that exist in schema and are allowed by permissions
			ast.children = permissionedFields.map((field) => ({
				type: 'field',
				name: field,
				fieldKey: field,
				whenCase: [],
				alias: false,
			}));

			injectCases(ast, rules, context.schema);
		}
	}

	const items = await fetchPermittedAstRootFields(ast, { schema: context.schema, knex: context.knex, rules });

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
		accessAllowed = items.every((item: any) => options.fields!.every((field) => toBoolean(item[field])));
	}

	// If returnAllowedRootFields, return intersection of allowed fields across all items
	if (options.returnAllowedRootFields) {
		// If there are no item-level rules, return the permissioned fields directly
		if (!hasItemRules) {
			return {
				accessAllowed,
				allowedRootFields: permissionedFields!,
			};
		}

		const allowedRootFields =
			items.length > 0 ? Object.keys(items[0]!).filter((field) => items.every((item: any) => item[field] === 1)) : [];

		return {
			accessAllowed,
			allowedRootFields,
		};
	}

	return { accessAllowed };
}
