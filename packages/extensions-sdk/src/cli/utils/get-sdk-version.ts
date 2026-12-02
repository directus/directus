import { resolve } from 'node:path';
import { readJson } from '@directus/utils/node';

const pkg = await readJson<{ version: string }>(resolve(import.meta.dirname, '../../../package.json'));

export default function getSdkVersion(): string {
	return pkg.version;
}
