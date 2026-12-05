import { ACCOUNTABILITY_REQUIREMENTS } from '@directus/system-data';
import { groupBy, mapValues } from 'lodash-es';

export { appRecommendedPermissions } from '@directus/system-data';

export const editablePermissionActions = ['create', 'read', 'update', 'delete', 'share'] as const;
export type EditablePermissionsAction = (typeof editablePermissionActions)[number];

// Actions the service layer restricts to admins, which no policy can grant.
export const disabledActions: Record<string, EditablePermissionsAction[]> = mapValues(
	groupBy(
		ACCOUNTABILITY_REQUIREMENTS.filter(({ requires }) => requires === 'admin'),
		'collection',
	),
	(rows) => rows.map(({ action }) => action),
);
