import type { Filter, PermissionsAction } from '@directus/types';
import type { Access, Rule } from '../permissions/types.js';

export type Grant = { collection: string; fields: string[]; action?: PermissionsAction; filter?: Filter };

/** Access with a rule per grant, of `read` unless given otherwise */
export function toAccess(grants: Grant[]): Access {
	const access: Partial<Record<PermissionsAction, Map<string, Rule[]>>> = { read: new Map() };

	for (const { collection, fields, action = 'read', filter = {} } of grants) {
		const rules = (access[action] ??= new Map());
		rules.set(collection, [...(rules.get(collection) ?? []), { filter, fields: new Set(fields) }]);
	}

	return access as Access;
}
