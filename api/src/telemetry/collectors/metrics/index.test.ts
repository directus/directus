import type { SchemaOverview } from '@directus/types';
import type { Knex } from 'knex';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useLogger } from '../../../logger/index.js';
import type {
	DatabaseMetrics,
	DeploymentMetrics,
	ExtensionBreakdown,
	ExtensionMetrics,
	FileMetrics,
	FlowMetrics,
	OAuthClientMetrics,
	OperationMetrics,
	PresetMetrics,
	RoleMetrics,
	TranslationMetrics,
	UserMetrics,
} from '../../types/report.js';
import { serviceCount } from '../../utils/service-count.js';
import { collectCollectionMetrics, type CollectionMetricsResult } from './collections.js';
import { collectDashboardMetrics, type DashboardMetricsResult } from './dashboards.js';
import { collectExtensionMetrics, type ReadExtensions } from './extensions.js';
import { collectRoleMetrics } from './roles.js';
import { collectMetrics as collect } from './index.js';

const distribution = { min: 0, max: 0, median: 0, mean: 0 };

const extensionsBySource = { count: 0, source: { registry: { count: 0 }, local: { count: 0 }, module: { count: 0 } } };

const extensionBreakdown = (): ExtensionBreakdown => ({
	bundles: { ...extensionsBySource },
	individual: { ...extensionsBySource },
	type: {
		display: { ...extensionsBySource },
		interface: { ...extensionsBySource },
		module: { ...extensionsBySource },
		layout: { ...extensionsBySource },
		panel: { ...extensionsBySource },
		theme: { ...extensionsBySource },
		endpoint: { ...extensionsBySource },
		hook: { ...extensionsBySource },
		operation: { ...extensionsBySource },
		bundle: { ...extensionsBySource },
		richtext: { ...extensionsBySource },
	},
});

vi.mock('../../../logger/index.js');

vi.mock('./collections.js', () => ({
	collectCollectionMetrics: vi.fn(
		async (): Promise<CollectionMetricsResult> => ({
			collections: {
				count: 0,
				shares: { ...distribution },
				fields: { ...distribution },
				items: { ...distribution },
				versioned: { count: 0, items: { ...distribution } },
				archive_app_filter: { count: 0, items: { ...distribution } },
				activity: {
					all: { count: 0, items: { ...distribution } },
					activity: { count: 0, items: { ...distribution } },
					none: { count: 0, items: { ...distribution } },
				},
			},
			totals: { items: 42, fields: 7, shares: 3 },
		}),
	),
}));

vi.mock('./files.js', () => ({
	collectFileMetrics: vi.fn(
		async (): Promise<FileMetrics> => ({
			count: 0,
			size: { sum: 0, min: 0, max: 0, mean: 0 },
			types: {},
		}),
	),
}));

vi.mock('./flows.js', () => ({
	collectFlowMetrics: vi.fn(
		async (): Promise<FlowMetrics> => ({
			active: { count: 0 },
			inactive: { count: 0 },
		}),
	),
}));

vi.mock('./roles.js', () => ({
	collectRoleMetrics: vi.fn(
		async (): Promise<RoleMetrics> => ({
			count: 0,
			users: { ...distribution },
			policies: { ...distribution },
			children: { ...distribution },
			depth: { ...distribution },
		}),
	),
}));

vi.mock('./translations.js', () => ({
	collectTranslationMetrics: vi.fn(
		async (): Promise<TranslationMetrics> => ({
			count: 0,
			language: { count: 0, translations: { ...distribution } },
		}),
	),
}));

vi.mock('./users.js', () => ({
	collectUserMetrics: vi.fn(
		async (): Promise<UserMetrics> => ({
			admin: { count: 0 },
			app: { count: 0 },
			api: { count: 0 },
		}),
	),
}));

vi.mock('./dashboards.js', () => ({
	collectDashboardMetrics: vi.fn(
		async (): Promise<DashboardMetricsResult> => ({
			dashboards: { count: 2, panels: { ...distribution } },
			totals: { panels: 5 },
		}),
	),
}));

vi.mock('./extensions.js', () => ({
	collectExtensionMetrics: vi.fn(
		async (): Promise<ExtensionMetrics> => ({
			active: extensionBreakdown(),
			inactive: extensionBreakdown(),
		}),
	),
}));

vi.mock('./database.js', () => ({
	collectDatabaseMetrics: vi.fn(
		async (): Promise<DatabaseMetrics> => ({
			size: null,
		}),
	),
}));

vi.mock('./operations.js', () => ({
	collectOperationMetrics: vi.fn(async (): Promise<OperationMetrics> => ({ count: 0, type: {} })),
}));

vi.mock('./presets.js', () => ({
	collectPresetMetrics: vi.fn(async (): Promise<PresetMetrics> => ({ count: 0, bookmarks: { count: 0 } })),
}));

vi.mock('./deployments.js', () => ({
	collectDeploymentMetrics: vi.fn(
		async (): Promise<DeploymentMetrics> => ({
			count: 0,
			provider: {},
			projects: { count: 0 },
			runs: { count: 0 },
		}),
	),
}));

vi.mock('./oauth-clients.js', () => ({
	collectOAuthClientMetrics: vi.fn(async (): Promise<OAuthClientMetrics> => ({ count: 0, registration: {} })),
}));

vi.mock('../../utils/service-count.js', () => ({
	serviceCount: vi.fn(async (): Promise<number> => 0),
}));

describe('collectMetrics', () => {
	const mockDb = {} as Knex;
	const mockSchema = {} as SchemaOverview;
	const readExtensions: ReadExtensions = vi.fn();
	const collectMetrics = (db: Knex, schema: SchemaOverview) => collect(db, schema, readExtensions);

	beforeEach(() => {
		vi.mocked(useLogger).mockReturnValue({ warn: vi.fn() } as any);
	});

	afterEach(() => {
		vi.clearAllMocks();
	});

	test('returns all metric sections', async () => {
		const result = await collectMetrics(mockDb, mockSchema);

		expect(result).toHaveProperty('collections');
		expect(result).toHaveProperty('shares');
		expect(result).toHaveProperty('items');
		expect(result).toHaveProperty('files');
		expect(result).toHaveProperty('users');
		expect(result).toHaveProperty('roles');
		expect(result).toHaveProperty('policies');
		expect(result).toHaveProperty('fields');
		expect(result).toHaveProperty('flows');
		expect(result).toHaveProperty('translations');
		expect(result).toHaveProperty('dashboards');
		expect(result).toHaveProperty('panels');
		expect(result).toHaveProperty('extensions');
		expect(result).toHaveProperty('database');
		expect(result).toHaveProperty('operations');
		expect(result).toHaveProperty('relations');
		expect(result).toHaveProperty('permissions');
		expect(result).toHaveProperty('folders');
		expect(result).toHaveProperty('comments');
		expect(result).toHaveProperty('versions');
		expect(result).toHaveProperty('presets');
		expect(result).toHaveProperty('deployments');
		expect(result).toHaveProperty('oauth_clients');
	});

	test('leaves api_requests to the report, since reading it resets the counters', async () => {
		const result = await collectMetrics(mockDb, mockSchema);
		expect(result).not.toHaveProperty('api_requests');
	});

	test('takes the item, field and share totals from the collections collector', async () => {
		const result = await collectMetrics(mockDb, mockSchema);

		expect(result.collections).toHaveProperty('count', 0);
		expect(result.collections).not.toHaveProperty('totals');
		expect(result.items).toStrictEqual({ count: 42 });
		expect(result.fields).toStrictEqual({ count: 7 });
		expect(result.shares).toStrictEqual({ count: 3 });
	});

	test('takes the panel total from the dashboards collector', async () => {
		const result = await collectMetrics(mockDb, mockSchema);

		expect(result.dashboards).toStrictEqual({ count: 2, panels: distribution });
		expect(result.panels).toStrictEqual({ count: 5 });
	});

	test('counts extensions from the shared extensions read', async () => {
		await collectMetrics(mockDb, mockSchema);

		expect(collectExtensionMetrics).toHaveBeenCalledWith(readExtensions);
	});

	test('no longer counts fields, shares or panels separately', async () => {
		await collectMetrics(mockDb, mockSchema);

		const counted = vi.mocked(serviceCount).mock.calls.map(([, , collection]) => collection);

		expect(counted).not.toContain('directus_fields');
		expect(counted).not.toContain('directus_shares');
		expect(counted).not.toContain('directus_panels');
	});

	test('nulls only the failing section when a collector throws', async () => {
		vi.mocked(collectRoleMetrics).mockRejectedValueOnce(new Error('no connection'));

		const result = await collectMetrics(mockDb, mockSchema);

		expect(result.roles).toBeNull();
		expect(result.users).not.toBeNull();
		expect(result.files).not.toBeNull();
	});

	test('nulls collections and its totals together when the collections collector throws', async () => {
		vi.mocked(collectCollectionMetrics).mockRejectedValueOnce(new Error('no connection'));

		const result = await collectMetrics(mockDb, mockSchema);

		expect(result.collections).toBeNull();
		expect(result.items).toBeNull();
		expect(result.fields).toBeNull();
		expect(result.shares).toBeNull();
	});

	test('nulls dashboards and panels together when the dashboards collector throws', async () => {
		vi.mocked(collectDashboardMetrics).mockRejectedValueOnce(new Error('no connection'));

		const result = await collectMetrics(mockDb, mockSchema);

		expect(result.dashboards).toBeNull();
		expect(result.panels).toBeNull();
	});

	test('nulls a service count when it throws', async () => {
		// Relations is the first of the plain service counts to be queued.
		vi.mocked(serviceCount).mockRejectedValueOnce(new Error('no connection'));

		const result = await collectMetrics(mockDb, mockSchema);

		expect(result.relations).toBeNull();
		expect(result.permissions).toStrictEqual({ count: 0 });
		expect(result.policies).toStrictEqual({ count: 0 });
	});
});
