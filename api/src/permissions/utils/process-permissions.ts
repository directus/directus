import type { Accountability, Filter, Permission } from '@directus/types';
import {
	coerceFilterValues,
	decodeFilter,
	expandImplicitOperators,
	parseFilter,
	parsePreset,
	resolveDynamicVariables,
} from '@directus/utils';

export interface ProcessPermissionsOptions {
	permissions: Permission[];
	accountability: Pick<Accountability, 'user' | 'role' | 'roles'>;
	permissionsContext: Record<string, any>;
}

export function processPermissions({ permissions, accountability, permissionsContext }: ProcessPermissionsOptions) {
	return permissions.map((permission) => {
		return {
			...permission,
			permissions: parseItemRule(permission.permissions, accountability, permissionsContext),
			// Validation rules are evaluated by Joi, which needs logical operators moved up to the top
			validation: parseFilter(permission.validation, accountability, permissionsContext),
			presets: parsePreset(permission.presets, accountability, permissionsContext),
		};
	});
}

/** Like `parseFilter`, but leaves the logical operators where they are, since build-ast normalizes item rules itself */
function parseItemRule(
	rule: Filter | null,
	accountability: ProcessPermissionsOptions['accountability'],
	context: Record<string, any>,
): Filter | null {
	const expanded = expandImplicitOperators(resolveDynamicVariables(decodeFilter(rule), accountability, context));

	return expanded && coerceFilterValues(expanded);
}
