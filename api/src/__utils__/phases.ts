import type { BenchOptions } from 'vitest';

type Stats = { mean: number; p50: number; p99: number };

function stats(samples: number[]): Stats {
	const sorted = [...samples].sort((a, b) => a - b);
	const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
	return { mean: samples.reduce((sum, sample) => sum + sample, 0) / samples.length, p50: at(0.5), p99: at(0.99) };
}

/**
 * Times the phases of a benchmarked function. Vitest only reports the duration of the whole function, `phases.options`
 * prints the duration of each phase in it once the benchmark ran, leaving out the warmup.
 */
export function createPhases(name: string) {
	let samples = new Map<string, number[]>();

	async function phase<T>(phase: string, fn: () => T | Promise<T>): Promise<T> {
		const start = performance.now();
		const result = await fn();
		const duration = performance.now() - start;

		const phaseSamples = samples.get(phase);
		if (phaseSamples) phaseSamples.push(duration);
		else samples.set(phase, [duration]);

		return result;
	}

	function print() {
		const results = [...samples].map(([phase, phaseSamples]) => ({ phase, ...stats(phaseSamples) }));
		const total = results.reduce((sum, { mean }) => sum + mean, 0);
		const format = (ms: number) => `${ms.toFixed(3)} ms`;

		// eslint-disable-next-line no-console
		console.log(`\n${name}`);

		// eslint-disable-next-line no-console
		console.table(
			Object.fromEntries(
				results.map(({ phase, mean, p50, p99 }) => [
					phase,
					{ mean: format(mean), p50: format(p50), p99: format(p99), share: `${((mean / total) * 100).toFixed(1)}%` },
				]),
			),
		);
	}

	const options: BenchOptions = {
		throws: true,
		setup: (_task, mode) => {
			if (mode === 'run') samples = new Map();
		},
		teardown: (_task, mode) => {
			if (mode === 'run') print();
		},
	};

	return { phase, options };
}
