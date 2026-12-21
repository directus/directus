import { writeFile } from 'node:fs/promises';

export async function writeJson(path: string, data: unknown, indent: string | number = '\t'): Promise<void> {
	await writeFile(path, JSON.stringify(data, null, indent) + '\n');
}
