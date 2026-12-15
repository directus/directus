import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Database, sandbox, type Sandbox } from '@directus/sandbox';
import { database } from '@utils/constants.js';
import { getUID } from '@utils/getUID.js';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

/**
 * The mysql driver connects to MySQL and MariaDB alike, so the report tells them apart by vendor
 */
const expectedVendor: Partial<Record<Database, string>> = {
	mysql: 'mysql',
	maria: 'mariadb',
};

describe('telemetry report', { timeout: 180_000 }, () => {
	let directus: Sandbox | undefined;
	let server: Server;
	let report: Promise<any>;

	beforeAll(async () => {
		// Stand in for the telemetry server and capture the report Directus sends on startup
		report = new Promise((resolve, reject) => {
			server = createServer((req, res) => {
				let body = '';

				req.on('data', (chunk) => (body += chunk));

				req.on('end', () => {
					res.writeHead(200).end();

					if (req.method === 'POST' && req.url === '/v2/events') {
						try {
							resolve(JSON.parse(body));
						} catch (error) {
							reject(error);
						}
					}
				});
			});
		});

		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

		const { port } = server.address() as AddressInfo;

		directus = await sandbox(database, {
			env: {
				TELEMETRY: 'true',
				TELEMETRY_URL: `http://127.0.0.1:${port}`,
				DB_FILENAME: `directus_test_${getUID()}.db`,
			},
		});
	});

	afterAll(async () => {
		await directus?.stop();
		server?.close();
	});

	test('reports the major and minor version of the database server', async () => {
		const { config } = await report;

		expect(config.database.version).toMatch(/^\d+\.\d+$/);
		expect(config.database.vendor).toBe(expectedVendor[database] ?? null);
	});

	test('reports the size of the database', async () => {
		const { metrics } = await report;

		expect(metrics.database.size).toBeGreaterThan(0);
	});
});
