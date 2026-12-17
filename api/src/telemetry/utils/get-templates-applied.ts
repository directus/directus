import type { SchemaOverview } from '@directus/types';
import { templates } from '../types/templates.js';

export function getTemplatesApplied(schema: SchemaOverview): string[] {
	return Object.entries(templates)
		.filter(([_key, requiredCollections]) => requiredCollections.every((c) => c in schema.collections))
		.map(([key]) => key);
}
