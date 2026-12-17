import { useEnv } from '@directus/env';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mockEnv } from '../../test-utils/env.js';
import { type TelemetryReport } from '../types/report.js';
import { type OwnerReport, sendReport } from './send-report.js';

vi.mock('@directus/env');

describe('sendReport', () => {
	beforeEach(() => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: vi.fn() }));
	});

	afterEach(() => {
		vi.clearAllMocks();
		vi.unstubAllGlobals();
	});

	test('Posts stringified report to configured ingress URL', async () => {
		const mockIngress = 'https://example.com';

		vi.mocked(useEnv).mockReturnValue(
			mockEnv({
				TELEMETRY_URL: mockIngress,
			}),
		);

		const url = new URL('/v2/events', mockIngress);

		const mockReport = {} as unknown as TelemetryReport;
		const reportStringified = JSON.stringify(mockReport);

		await sendReport(mockReport);

		expect(global.fetch).toHaveBeenCalledWith(url, {
			method: 'POST',
			body: reportStringified,
			headers: {
				'Content-Type': 'application/json',
			},
		});
	});

	test('Sets optional authorization header based on configured auth var', async () => {
		const mockIngress = 'https://example.com';

		vi.mocked(useEnv).mockReturnValue(
			mockEnv({
				TELEMETRY_URL: mockIngress,
				TELEMETRY_AUTHORIZATION: 'test-auth',
			}),
		);

		const url = new URL('/v2/events', mockIngress);

		const mockReport = {} as unknown as TelemetryReport;
		const reportStringified = JSON.stringify(mockReport);

		await sendReport(mockReport);

		expect(global.fetch).toHaveBeenCalledWith(url, {
			method: 'POST',
			body: reportStringified,
			headers: {
				Authorization: 'test-auth',
				'Content-Type': 'application/json',
			},
		});
	});

	test('Throws error if post was not successful', async () => {
		vi.mocked(global.fetch).mockResolvedValue({
			ok: false,
			text: vi.fn().mockResolvedValue('test-error'),
			status: 503,
		} as unknown as Response);

		const mockIngress = 'https://example.com';

		vi.mocked(useEnv).mockReturnValue(
			mockEnv({
				TELEMETRY_URL: mockIngress,
				TELEMETRY_AUTHORIZATION: 'test-auth',
			}),
		);

		const mockReport = {} as unknown as TelemetryReport;

		await expect(sendReport(mockReport)).rejects.toThrowError('[503] test-error');
	});

	test('Sends to /v1/owner on owner payload', async () => {
		const mockIngress = 'https://example.com';

		vi.mocked(useEnv).mockReturnValue(
			mockEnv({
				COMPLIANCE_URL: mockIngress,
				TELEMETRY_AUTHORIZATION: 'test-auth',
				PROJECT_OWNER_ENABLED: true,
			}),
		);

		await sendReport({
			project_owner: '',
			version: '',
			org_name: '',
			product_updates: false,
			project_id: '',
			project_usage: 'personal',
		});

		expect(vi.mocked(global.fetch)).toHaveBeenCalled();
		expect(vi.mocked(global.fetch).mock.calls[0]![0].toString()).toEqual('https://example.com/v1/owner');
	});

	test('Does not send owner report when PROJECT_OWNER_ENABLED is false', async () => {
		vi.mocked(useEnv).mockReturnValue(
			mockEnv({
				COMPLIANCE_URL: 'https://example.com',
				PROJECT_OWNER_ENABLED: false,
			}),
		);

		await sendReport({ project_owner: '' } as unknown as OwnerReport);

		expect(vi.mocked(global.fetch)).not.toHaveBeenCalled();
	});

	test('Still sends telemetry report when PROJECT_OWNER_ENABLED is false', async () => {
		vi.mocked(useEnv).mockReturnValue(
			mockEnv({
				TELEMETRY_URL: 'https://example.com',
				PROJECT_OWNER_ENABLED: false,
			}),
		);

		await sendReport({} as unknown as TelemetryReport);

		expect(vi.mocked(global.fetch)).toHaveBeenCalled();
		expect(vi.mocked(global.fetch).mock.calls[0]![0].toString()).toEqual('https://example.com/v2/events');
	});
});
