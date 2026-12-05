import { ACCOUNTABILITY_REQUIREMENTS } from '@directus/system-data';

export { appRecommendedPermissions } from '@directus/system-data';

export const editablePermissionActions = ['create', 'read', 'update', 'delete', 'share'] as const;
export type EditablePermissionsAction = (typeof editablePermissionActions)[number];

// Actions the service layer restricts to admins, which no policy can grant.
export const disabledActions: Record<string, EditablePermissionsAction[]> = {};

for (const { collection, action, requires } of ACCOUNTABILITY_REQUIREMENTS) {
	if (requires === 'admin') (disabledActions[collection] ??= []).push(action);
}
