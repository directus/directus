import { readFile } from 'node:fs/promises';

/**
 * Read and parse a JSON file
 */
export async function readJson<T = any>(path: string): Promise<T> {
	return JSON.parse(await readFile(path, 'utf8'));
}
