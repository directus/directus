import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { readJson } from './read-json.js';

describe('readJson', () => {
	let dir: string;

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), 'read-json-'));
	});

	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	test('returns the parsed contents of a JSON file', async () => {
		const path = join(dir, 'data.json');
		await writeFile(path, JSON.stringify({ name: 'test', nested: { value: 1 } }));

		expect(await readJson(path)).toEqual({ name: 'test', nested: { value: 1 } });
	});

	test('rejects when the file does not exist', async () => {
		await expect(readJson(join(dir, 'missing.json'))).rejects.toThrow();
	});

	test('rejects when the file is not valid JSON', async () => {
		const path = join(dir, 'invalid.json');
		await writeFile(path, '{ invalid');

		await expect(readJson(path)).rejects.toThrow(SyntaxError);
	});
});
