import { EXTENSION_TYPES } from '@directus/constants';
import { DEFAULT_REGISTRY } from '@directus/extensions-registry';
import type { ApiOutput, ExtensionType, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { once } from 'lodash-es';
import { ExtensionsService } from '../../../services/extensions.js';
import type { ExtensionBreakdown, ExtensionCountBySource, ExtensionMetrics } from '../../types/report.js';

export type ReadExtensions = () => Promise<ApiOutput[]>;

/**
 * The extension metrics and the installed registry extensions are both derived from the installed
 * extensions, so a report reads them once and shares the result between the two.
 */
export function createExtensionsReader(db: Knex, schema: SchemaOverview): ReadExtensions {
	return once(() => new ExtensionsService({ knex: db, schema }).readAll({ emitEvents: false }));
}

export async function collectExtensionMetrics(readExtensions: ReadExtensions): Promise<ExtensionMetrics> {
	const extensions = await readExtensions();

	const active = createEmptyBreakdown();
	const inactive = createEmptyBreakdown();

	for (const extension of extensions) {
		const target = extension.meta.enabled ? active : inactive;
		const source = extension.meta.source;
		const type = extension.schema?.type;

		if (!type || !isExtensionType(type)) continue;

		const isBundle = type === 'bundle';
		const isBundleChild = extension.bundle !== null;

		const bucket = target.type[type];
		bucket.count += 1;
		bucket.source[source].count += 1;

		if (!isBundleChild) {
			target.bundles.count += 1;
			target.bundles.source[source].count += 1;
		}

		if (!isBundle) {
			target.individual.count += 1;
			target.individual.source[source].count += 1;
		}
	}

	return { active, inactive };
}

/**
 * Lists the installed marketplace extensions by id, version and whether they're enabled. Only extensions from the
 * default registry are listed, since the ids of a custom registry mean nothing outside of it.
 */
export async function collectInstalledRegistryExtensions(
	readExtensions: ReadExtensions,
	env: Record<string, unknown>,
): Promise<Array<{ id: string; version: string; enabled: boolean }>> {
	if (
		env['MARKETPLACE_REGISTRY'] &&
		typeof env['MARKETPLACE_REGISTRY'] === 'string' &&
		env['MARKETPLACE_REGISTRY'] !== DEFAULT_REGISTRY
	) {
		return [];
	}

	const extensions = await readExtensions();
	const results: Array<{ id: string; version: string; enabled: boolean }> = [];

	for (const ext of extensions) {
		if (ext.meta.source !== 'registry' || ext.bundle !== null || !ext.schema) continue;
		const version = 'version' in ext.schema ? ext.schema.version : undefined;
		if (!version) continue;
		results.push({ id: ext.meta.id, version, enabled: ext.meta.enabled });
	}

	return results;
}

export function createEmptyBreakdown(): ExtensionBreakdown {
	const emptyCountBySource = (): ExtensionCountBySource => ({
		count: 0,
		source: {
			registry: { count: 0 },
			local: { count: 0 },
			module: { count: 0 },
		},
	});

	return {
		bundles: emptyCountBySource(),
		individual: emptyCountBySource(),
		type: Object.fromEntries(EXTENSION_TYPES.map((type) => [type, emptyCountBySource()])) as ExtensionBreakdown['type'],
	};
}

function isExtensionType(type: string): type is ExtensionType {
	return (EXTENSION_TYPES as readonly string[]).includes(type);
}
