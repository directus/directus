import { describe, expect, test } from 'vitest';
import { collectFilesConfig } from './files.js';

describe('collectFilesConfig', () => {
	test('returns null for unset sizes', () => {
		expect(collectFilesConfig({})).toStrictEqual({ max_upload_size: null, import_max_file_size: null });
	});

	test('reads configured sizes, which the env parses into bytes', () => {
		expect(collectFilesConfig({ FILES_MAX_UPLOAD_SIZE: 104_857_600, IMPORT_MAX_FILE_SIZE: 52_428_800 })).toStrictEqual({
			max_upload_size: 104_857_600,
			import_max_file_size: 52_428_800,
		});
	});
});
