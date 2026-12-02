import { cp, mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { useEnv } from '@directus/env';
import { ErrorCode, InvalidPayloadError, isDirectusError, ServiceUnavailableError } from '@directus/errors';
import { EXTENSION_PKG_KEY, ExtensionManifest } from '@directus/extensions';
import { download, type DownloadOptions } from '@directus/extensions-registry';
import DriverLocal from '@directus/storage-driver-local';
import { readJson } from '@directus/utils/node';
import Queue from 'p-queue';
import { extract } from 'tar';
import { EXTENSIONS } from '../../../constants.js';
import { useLogger } from '../../../logger/index.js';
import { getStorage } from '../../../storage/index.js';
import { getExtensionsPath } from '../get-extensions-path.js';

const env = useEnv();

// Registry folders are named after the version id; reject anything that could escape the registry directory
const SAFE_FOLDER_REGEX = /^[\w-]+$/;

/**
 * Atomic rename, falling back to a copy when source and destination are on different devices (EXDEV)
 */
async function moveDir(src: string, dest: string) {
	try {
		await rename(src, dest);
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;

		try {
			await cp(src, dest, { recursive: true });
		} catch (copyErr) {
			await rm(dest, { recursive: true, force: true });
			throw copyErr;
		}
	}
}

export class InstallationManager {
	extensionPath = getExtensionsPath();

	async install(versionId: string) {
		if (!SAFE_FOLDER_REGEX.test(versionId)) {
			throw new InvalidPayloadError({ reason: 'Invalid extension version id' });
		}

		const logger = useLogger();
		const tempDir = join(env.TEMP_PATH, 'marketplace', versionId);
		const tmpStorage = new DriverLocal({ root: tempDir });

		try {
			await mkdir(tempDir, { recursive: true });

			const options: DownloadOptions = {};

			if (env.MARKETPLACE_REGISTRY) {
				options.registry = env.MARKETPLACE_REGISTRY;
			}

			let tarReadableStream;

			try {
				tarReadableStream = await download(versionId, env.MARKETPLACE_TRUST === 'sandbox', options);
			} catch (error) {
				throw new ServiceUnavailableError(
					{ service: 'marketplace', reason: 'Could not download the extension' },
					{ cause: error },
				);
			}

			if (!tarReadableStream) {
				throw new Error(`No readable stream returned from download`);
			}

			const tarStream = Readable.fromWeb(tarReadableStream as ReadableStream);
			const tarPath = join(tempDir, `bin.tar.tgz`);
			await tmpStorage.write('bin.tar.tgz', tarStream);

			/**
			 * NPM modules that are packed are always tarballed in a folder called "package"
			 */
			const extractedPath = 'package';

			await extract({
				file: tarPath,
				cwd: tempDir,
			});

			const packageFile = await readJson(join(tempDir, extractedPath, 'package.json'));

			const extensionManifest = await ExtensionManifest.parseAsync(packageFile);

			if (!extensionManifest[EXTENSION_PKG_KEY]?.type) {
				throw new Error(`Extension type not found in package.json`);
			}

			if (env.EXTENSIONS_LOCATION) {
				// Upload the extension into the configured extensions location
				const storage = await getStorage();
				const remoteDisk = storage.location(env.EXTENSIONS_LOCATION);

				const queue = new Queue({ concurrency: EXTENSIONS.STORAGE_MAX_CONCURRENCY });

				for await (const filepath of tmpStorage.list(extractedPath)) {
					const readStream = await tmpStorage.read(filepath);

					const remotePath = join(
						env.EXTENSIONS_PATH,
						'.registry',
						versionId,
						filepath.substring(extractedPath.length),
					);

					queue.add(() => remoteDisk.write(remotePath, readStream));
				}

				await queue.onIdle();
			}

			// move to regular local extensions folder
			const dest = join(this.extensionPath, '.registry', versionId);
			await rm(dest, { recursive: true, force: true });
			await mkdir(dirname(dest), { recursive: true });
			await moveDir(join(tempDir, extractedPath), dest);
		} catch (err) {
			logger.warn(err);

			// rethrow marketplace servic unavailable
			if (isDirectusError(err, ErrorCode.ServiceUnavailable)) {
				throw err;
			}

			throw new ServiceUnavailableError(
				{ service: 'extensions', reason: 'Failed to extract the extension or write it to storage' },
				{ cause: err },
			);
		} finally {
			await rm(tempDir, { recursive: true });
		}
	}

	async uninstall(folder: string) {
		if (!SAFE_FOLDER_REGEX.test(folder)) {
			throw new InvalidPayloadError({ reason: 'Invalid extension folder' });
		}

		if (env.EXTENSIONS_LOCATION) {
			const storage = await getStorage();
			const remoteDisk = storage.location(env.EXTENSIONS_LOCATION);

			const queue = new Queue({ concurrency: EXTENSIONS.STORAGE_MAX_CONCURRENCY });

			const prefix = join(env.EXTENSIONS_PATH, '.registry', folder);

			for await (const filepath of remoteDisk.list(prefix)) {
				queue.add(() => remoteDisk.delete(filepath));
			}

			await queue.onIdle();
		}

		const path = join(this.extensionPath, '.registry', folder);
		await rm(path, { recursive: true, force: true });
	}
}
