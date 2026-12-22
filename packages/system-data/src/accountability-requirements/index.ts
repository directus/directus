import type { PermissionsAction } from '../types.js';
import requirements from './accountability-requirements.yaml';

type Requirements = Record<string, Partial<Record<PermissionsAction, 'admin' | 'user'>>>;

export function getAccountabilityRequirement(collection: string, action: PermissionsAction): 'admin' | 'user' | null {
	return (requirements as Requirements)[collection]?.[action] ?? null;
}
