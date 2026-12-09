import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { createDirectus, createFlow, createOperation, rest, staticToken, updateFlow } from '@directus/sdk';
import { database } from '@utils/constants.js';
import { getUID } from '@utils/getUID.js';
import { sandboxPort } from '@utils/sandbox-port.js';
import { useSandbox } from '@utils/sandbox.js';
import { expect, test } from 'vitest';

/** Fires every 4 seconds, which has to stay above SETTLE by more than a tick can be delayed. */
const CRON = '*/4 * * * * *';

/**
 * How long to wait for a tick's remaining nodes to report in.
 */
const SETTLE = 2000;

/** Timeout in case the test hangs. */
const TICK_DEADLINE = 30_000;

/**
 * A scheduled flow on two nodes: with a shared synchronization store exactly one node claims each
 * tick, without one both nodes run the tick for themselves.
 */
const CONFIGS = [
	{ name: 'a shared synchronization store', store: 'redis', runsPerTick: 1 },
	{ name: 'no shared synchronization store', store: 'memory', runsPerTick: 2 },
] as const;

for (const [index, { name, store, runsPerTick }] of CONFIGS.entries()) {
	test(`a scheduled flow across two nodes with ${name}`, { timeout: 180_000 }, async () => {
		const scope = randomUUID();

		const directus = await useSandbox(database, {
			instances: '2',
			port: sandboxPort(index),
			extras: { redis: true },
			env: {
				SYNCHRONIZATION_STORE: store,
				SYNCHRONIZATION_NAMESPACE: `directus-${database}-${store}`,
				DB_FILENAME: `directus_test_${getUID()}_${store}.db`,
			},
			docker: { suffix: `${getUID()}${store}` },
		});

		const api = createDirectus<unknown>(`http://localhost:${directus.apis[0]!.port}`)
			.with(rest())
			.with(staticToken('admin'));

		const flow = await api.request(
			createFlow({
				name: 'webhook schedule',
				status: 'active',
				trigger: 'schedule',
				options: { cron: CRON },
			}),
		);

		const operation = await api.request(
			createOperation({
				position_x: 19,
				position_y: 1,
				name: 'Log to Console',
				key: 'log_to_console',
				type: 'log',
				flow: flow.id,
				options: { message: scope },
			}),
		);

		await api.request(updateFlow(flow.id, { operation: operation.id }));

		// Runs of the tick being measured, keyed by the node that reported them. The third argument
		// is the log group chain, whose last entry identifies the API instance.
		const runs: Record<string, number> = {};
		let measuring = false;

		const tick = (label: string) => {
			const { promise, resolve } = Promise.withResolvers<void>();

			return {
				seen: resolve,
				async fired() {
					const abort = new AbortController();

					try {
						const outcome = await Promise.race([
							promise.then(() => 'fired' as const),
							sleep(TICK_DEADLINE, 'timeout' as const, { signal: abort.signal }),
						]);

						if (outcome === 'timeout') {
							throw new Error(`Timed out after ${TICK_DEADLINE}ms waiting for the ${label} tick`);
						}
					} finally {
						abort.abort();
					}
				},
			};
		};

		const warmup = tick('warmup');
		const measured = tick('measured');

		directus.logger.onLog((msg, _level, groups) => {
			if (!msg.includes(scope)) return;

			if (!measuring) {
				warmup.seen();
				return;
			}

			const node = groups.at(-1) ?? 'single';
			runs[node] = (runs[node] ?? 0) + 1;
			measured.seen();
		});

		await warmup.fired();
		await sleep(SETTLE);

		measuring = true;

		// Measure exactly one tick. The count does not depend on how long anything took to get here,
		// only on how many nodes claimed this single boundary.
		await measured.fired();
		await sleep(SETTLE);

		const total = Object.values(runs).reduce((v, a) => a + v, 0);

		expect(total).toBe(runsPerTick);
		expect(Object.keys(runs)).toHaveLength(runsPerTick);

		await directus.stop();
	});
}
