/**
 * Coerce an env value to a number, or null when unset, disabled or non-numeric. The env parses durations into
 * milliseconds and sizes into bytes, and sets some durations to false to disable them.
 */
export function numberOrNull(value: unknown): number | null {
	if (value === undefined || value === null || value === '' || typeof value === 'boolean') return null;
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : null;
}

/** Coerce an env value to a string, or null when unset. */
export function stringOrNull(value: unknown): string | null {
	if (value === undefined || value === null || value === '') return null;
	return String(value);
}
