import pLimit from 'p-limit';
import { useLogger } from '../../logger/index.js';

export const MAX_CONCURRENT_COLLECTORS = 4;

/**
 * A collector that hangs would otherwise hold one of the concurrency slots for good. The timeout only frees the
 * slot, a query that is still running keeps its database connection until it completes.
 */
export const COLLECTOR_TIMEOUT_MS = 60_000;

const limit = pLimit(MAX_CONCURRENT_COLLECTORS);

export async function safeCollect<T>(name: string, collect: () => Promise<T>): Promise<T | null> {
	return limit(async () => {
		let timeout: ReturnType<typeof setTimeout> | undefined;

		try {
			return await Promise.race([
				collect(),
				new Promise<never>((_resolve, reject) => {
					timeout = setTimeout(
						() => reject(new Error(`Timed out after ${COLLECTOR_TIMEOUT_MS}ms`)),
						COLLECTOR_TIMEOUT_MS,
					);
				}),
			]);
		} catch (error) {
			useLogger().warn(error, `Telemetry collector "${name}" failed, omitting it from the report`);
			return null;
		} finally {
			clearTimeout(timeout);
		}
	});
}
