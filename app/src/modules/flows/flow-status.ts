import { INACTIVE_LICENSE_STATUS } from '@directus/constants';
import { i18n } from '@/lang';

export function flowStatusLabel(status: string): string {
	if (status === 'active') return i18n.global.t('active');
	if (status === INACTIVE_LICENSE_STATUS) return i18n.global.t('inactive_license');
	return i18n.global.t('inactive');
}

// The license status is only listed for a flow that already has it, so admins can't pick it by hand
export function flowStatusItems(current: string): { text: string; value: string }[] {
	const statuses = ['active', 'inactive'];

	if (current === INACTIVE_LICENSE_STATUS) statuses.push(INACTIVE_LICENSE_STATUS);

	return statuses.map((value) => ({ text: flowStatusLabel(value), value }));
}
