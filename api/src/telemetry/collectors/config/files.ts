import type { TelemetryConfig } from '../../types/report.js';
import { numberOrNull } from '../../utils/env-value.js';

export function collectFilesConfig(env: Record<string, unknown>): TelemetryConfig['files'] {
	return {
		max_upload_size: numberOrNull(env['FILES_MAX_UPLOAD_SIZE']),
		import_max_file_size: numberOrNull(env['IMPORT_MAX_FILE_SIZE']),
	};
}
