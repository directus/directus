import { getAccountabilityRequirement } from '@directus/system-data';
import type { PermissionsAction } from '@directus/types';

export { appRecommendedPermissions } from '@directus/system-data';

export const editablePermissionActions = ['create', 'read', 'update', 'delete', 'share'] as const;
export type EditablePermissionsAction = (typeof editablePermissionActions)[number];

export function isAdminOnlyAction(collection: string, action: PermissionsAction): boolean {
	return getAccountabilityRequirement(collection, action) === 'admin';
}
