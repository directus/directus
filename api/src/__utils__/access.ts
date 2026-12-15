import type { Permission, PermissionsAction } from '@directus/types';
import type { Access, RawRule, Rule } from '../permissions/types.js';

type PartialPermission = Partial<Omit<Permission, 'fields'>> & { fields: string[] };

export type Grant = PartialPermission & Pick<Permission, 'collection'>;

/** Rule of a `read` permission on all rows, unless given otherwise. Its filters are taken as resolved */
export function toRule({ fields, ...permission }: PartialPermission): Rule {
	const rule: RawRule = {
		policy: null,
		collection: '',
		action: 'read',
		permissions: null,
		validation: null,
		presets: null,
		...permission,
		fields: new Set(fields),
	};

	return rule as Rule;
}

/** Access of `read` and `action`, with a rule per grant, of `read` unless given otherwise */
export function toAccess<A extends PermissionsAction = 'read'>(grants: Grant[], action?: A): Access<A> {
	const access: Partial<Record<PermissionsAction, Map<string, Rule[]>>> = { read: new Map() };

	if (action) access[action] ??= new Map();

	for (const grant of grants) {
		const rules = (access[grant.action ?? 'read'] ??= new Map());
		rules.set(grant.collection, [...(rules.get(grant.collection) ?? []), toRule(grant)]);
	}

	return access as Access<A>;
}
