import type { ApiOutput, SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { describe, expect, test, vi } from 'vitest';
import { ExtensionsService } from '../../../services/extensions.js';
import {
	collectExtensionMetrics,
	collectInstalledRegistryExtensions,
	createEmptyBreakdown,
	createExtensionsReader,
	type ReadExtensions,
} from './extensions.js';

vi.mock('@directus/extensions-registry', () => ({
	DEFAULT_REGISTRY: 'https://registry.directus.io',
}));

vi.mock('../../../services/extensions.js', () => ({
	ExtensionsService: vi.fn(),
}));

const reader = (extensions: unknown[]): ReadExtensions => vi.fn().mockResolvedValue(extensions as ApiOutput[]);

describe('createExtensionsReader', () => {
	test('reads the installed extensions once, without emitting events', async () => {
		const readAll = vi.fn().mockResolvedValue([]);

		vi.mocked(ExtensionsService).mockImplementation(function () {
			return { readAll } as any;
		});

		const readExtensions = createExtensionsReader({} as Knex, {} as SchemaOverview);

		await Promise.all([readExtensions(), readExtensions()]);

		expect(readAll).toHaveBeenCalledOnce();
		expect(readAll).toHaveBeenCalledWith({ emitEvents: false });
	});
});

describe('createEmptyBreakdown', () => {
	const emptySource = { registry: { count: 0 }, local: { count: 0 }, module: { count: 0 } };
	const emptyCountBySource = { count: 0, source: emptySource };

	test('returns zeroed breakdown with all extension types', () => {
		const result = createEmptyBreakdown();
		expect(result.bundles).toEqual(emptyCountBySource);
		expect(result.individual).toEqual(emptyCountBySource);
		expect(result.type.display).toEqual(emptyCountBySource);
		expect(result.type.interface).toEqual(emptyCountBySource);
		expect(result.type.module).toEqual(emptyCountBySource);
		expect(result.type.layout).toEqual(emptyCountBySource);
		expect(result.type.panel).toEqual(emptyCountBySource);
		expect(result.type.theme).toEqual(emptyCountBySource);
		expect(result.type.endpoint).toEqual(emptyCountBySource);
		expect(result.type.hook).toEqual(emptyCountBySource);
		expect(result.type.operation).toEqual(emptyCountBySource);
		expect(result.type.bundle).toEqual(emptyCountBySource);
		expect(result.type.richtext).toEqual(emptyCountBySource);
	});
});

describe('collectExtensionMetrics', () => {
	test('returns empty breakdowns when no extensions', async () => {
		const result = await collectExtensionMetrics(reader([]));
		expect(result.active.bundles.count).toBe(0);
		expect(result.active.individual.count).toBe(0);
		expect(result.inactive.bundles.count).toBe(0);
		expect(result.inactive.individual.count).toBe(0);
	});

	test('categorises enabled non-bundled extensions', async () => {
		const result = await collectExtensionMetrics(
			reader([
				{ bundle: null, meta: { enabled: true, source: 'local' }, schema: { type: 'hook' } },
				{ bundle: null, meta: { enabled: true, source: 'registry' }, schema: { type: 'panel' } },
			]),
		);

		expect(result.active.bundles.count).toBe(2);
		expect(result.active.bundles.source.local.count).toBe(1);
		expect(result.active.bundles.source.registry.count).toBe(1);
		expect(result.active.individual.count).toBe(2);
		expect(result.active.individual.source.local.count).toBe(1);
		expect(result.active.individual.source.registry.count).toBe(1);
		expect(result.active.type.hook.count).toBe(1);
		expect(result.active.type.panel.count).toBe(1);
		expect(result.inactive.bundles.count).toBe(0);
	});

	test('categorises disabled extensions into inactive breakdown', async () => {
		const result = await collectExtensionMetrics(
			reader([{ bundle: null, meta: { enabled: false, source: 'registry' }, schema: { type: 'display' } }]),
		);

		expect(result.active.bundles.count).toBe(0);
		expect(result.inactive.bundles.count).toBe(1);
		expect(result.inactive.individual.count).toBe(1);
		expect(result.inactive.type.display.count).toBe(1);
	});

	test('skips extensions with null schema entirely', async () => {
		const result = await collectExtensionMetrics(
			reader([{ bundle: null, meta: { enabled: true, source: 'registry' }, schema: null }]),
		);

		expect(result.active.bundles.count).toBe(0);
		expect(result.active.individual.count).toBe(0);
	});

	test('counts richtext extensions', async () => {
		const result = await collectExtensionMetrics(
			reader([{ bundle: null, meta: { enabled: true, source: 'registry' }, schema: { type: 'richtext' } }]),
		);

		expect(result.active.type.richtext.count).toBe(1);
		expect(result.active.individual.count).toBe(1);
	});

	test('skips extensions of an unknown type', async () => {
		const result = await collectExtensionMetrics(
			reader([{ bundle: null, meta: { enabled: true, source: 'local' }, schema: { type: 'not-a-type' } }]),
		);

		expect(result.active.bundles.count).toBe(0);
		expect(result.active.individual.count).toBe(0);
	});

	test('separates bundle and individual counting for bundled extensions', async () => {
		const result = await collectExtensionMetrics(
			reader([
				{ bundle: null, meta: { enabled: true, source: 'registry' }, schema: { type: 'bundle' } },
				{ bundle: 'parent-id', meta: { enabled: true, source: 'registry' }, schema: { type: 'interface' } },
				{ bundle: 'parent-id', meta: { enabled: true, source: 'registry' }, schema: { type: 'interface' } },
			]),
		);

		expect(result.active.bundles.count).toBe(1);
		expect(result.active.bundles.source.registry.count).toBe(1);

		expect(result.active.individual.count).toBe(2);
		expect(result.active.individual.source.registry.count).toBe(2);

		expect(result.active.type.bundle.count).toBe(1);
		expect(result.active.type.interface.count).toBe(2);
	});
});

describe('collectInstalledRegistryExtensions', () => {
	const defaultRegistry = { MARKETPLACE_REGISTRY: 'https://registry.directus.io' };

	const registryExtension = (id: string, version: string | undefined, type = 'operation', enabled = true) => ({
		id,
		bundle: null,
		meta: { id, source: 'registry', enabled },
		schema: { name: `@directus-labs/${id}`, version, type },
	});

	test('returns installed registry extensions with id, version and whether they are enabled', async () => {
		const result = await collectInstalledRegistryExtensions(
			reader([
				registryExtension('ext-1', '1.0.0'),
				registryExtension('ext-2', '2.1.0', 'interface'),
				registryExtension('ext-3', '0.4.0', 'hook', false),
			]),
			defaultRegistry,
		);

		expect(result).toEqual([
			{ id: 'ext-1', version: '1.0.0', enabled: true },
			{ id: 'ext-2', version: '2.1.0', enabled: true },
			{ id: 'ext-3', version: '0.4.0', enabled: false },
		]);
	});

	test('lists registry extensions when MARKETPLACE_REGISTRY is not set', async () => {
		const result = await collectInstalledRegistryExtensions(reader([registryExtension('ext-1', '1.0.0')]), {});

		expect(result).toEqual([{ id: 'ext-1', version: '1.0.0', enabled: true }]);
	});

	test('excludes bundle children', async () => {
		const result = await collectInstalledRegistryExtensions(
			reader([
				registryExtension('bundle-1', '1.0.0', 'bundle'),
				{
					id: 'child-1',
					bundle: 'bundle-1',
					meta: { id: 'child-1', source: 'registry', enabled: true },
					schema: { name: 'radio-cards-interface', type: 'interface' },
				},
			]),
			defaultRegistry,
		);

		expect(result).toEqual([{ id: 'bundle-1', version: '1.0.0', enabled: true }]);
	});

	test('excludes non-registry extensions', async () => {
		const result = await collectInstalledRegistryExtensions(
			reader([
				{
					id: 'local-ext',
					bundle: null,
					meta: { id: 'local-ext', source: 'local', enabled: true },
					schema: { name: 'my-local-hook', version: '0.1.0', type: 'hook' },
				},
			]),
			defaultRegistry,
		);

		expect(result).toEqual([]);
	});

	test('excludes registry extensions without a schema or version', async () => {
		const result = await collectInstalledRegistryExtensions(
			reader([
				{ id: 'no-schema', bundle: null, meta: { id: 'no-schema', source: 'registry', enabled: true }, schema: null },
				registryExtension('no-version', undefined),
			]),
			defaultRegistry,
		);

		expect(result).toEqual([]);
	});

	test('returns an empty list without reading extensions when a custom registry is configured', async () => {
		const readExtensions = reader([registryExtension('ext-1', '1.0.0')]);

		const result = await collectInstalledRegistryExtensions(readExtensions, {
			MARKETPLACE_REGISTRY: 'https://custom-registry.example.com',
		});

		expect(result).toEqual([]);
		expect(readExtensions).not.toHaveBeenCalled();
	});
});
