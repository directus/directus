import type { Accountability, Permission } from '@directus/types';
import { parseFilter, parsePreset } from '@directus/utils';

export interface ProcessPermissionsOptions<P extends Pick<Permission, 'permissions' | 'validation' | 'presets'>> {
	permissions: P[];
	accountability: Pick<Accountability, 'user' | 'role' | 'roles'>;
	permissionsContext: Record<string, any>;
}

export function processPermissions<P extends Pick<Permission, 'permissions' | 'validation' | 'presets'>>({
	permissions,
	accountability,
	permissionsContext,
}: ProcessPermissionsOptions<P>): P[] {
	return permissions.map((permission) => {
		return {
			...permission,
			permissions: parseFilter(permission.permissions, accountability, permissionsContext),
			validation: parseFilter(permission.validation, accountability, permissionsContext),
			presets: parsePreset(permission.presets, accountability, permissionsContext),
		};
	});
}
