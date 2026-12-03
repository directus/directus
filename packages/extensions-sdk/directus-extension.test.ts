import { existsSync } from 'node:fs';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { JAVASCRIPT_FILE_EXTS } from '@directus/constants';
import { EXTENSION_LANGUAGES } from '@directus/extensions';
import { readJson } from '@directus/utils/node';
import { execa } from 'execa';
import { afterAll, describe, expect, test, vi } from 'vitest';
import add from './src/cli/commands/add.js';
import { create } from './src/cli/index.js';
import { writeJson } from './src/cli/utils/json.js';
import { languageToShort } from './src/cli/utils/languages.js';

const { prompt } = vi.hoisted(() => ({ prompt: vi.fn() }));

vi.mock('inquirer', () => ({ default: { prompt } }));

const TEST_PREFIX = 'temp-extension';

afterAll(async () => {
	// Remove all temp test artifacts
	const testArtifacts = (await readdir(process.cwd())).filter((file) => file.startsWith(TEST_PREFIX));

	for (const tempArtifact of testArtifacts) {
		await rm(tempArtifact, { recursive: true, force: true });
	}
});

describe('create and build', () => {
	function getConfigFileContent(configFileName: string) {
		switch (configFileName) {
			case 'extension.config.js':
			case 'extension.config.mjs':
				return `export default { plugins: [] };`;
			case 'extension.config.cjs':
				return `module.exports = { plugins: [] };`;
			default:
				return '';
		}
	}

	// Test one extension from each of app/api/hybrid extensions, and each config file names
	test.each(
		['interface', 'endpoint', 'operation'].map((extensionType, index) => {
			return { extensionType, configFileName: `extension.config.${JAVASCRIPT_FILE_EXTS[index]}` };
		}),
	)(
		`$extensionType extension with $configFileName config file`,
		async ({ extensionType, configFileName }) => {
			const currentTime = Date.now();

			for (const language of EXTENSION_LANGUAGES) {
				const testExtensionPath = `${TEST_PREFIX}-init-${extensionType}-${language}-${currentTime}`;

				// Create extension
				await create(extensionType, testExtensionPath, { language });

				if (extensionType === 'operation') {
					expect(existsSync(resolve(testExtensionPath, 'src', `api.${languageToShort(language)}`))).toBe(true);
					expect(existsSync(resolve(testExtensionPath, 'src', `app.${languageToShort(language)}`))).toBe(true);
				} else {
					expect(existsSync(resolve(testExtensionPath, 'src', `index.${languageToShort(language)}`))).toBe(true);
				}

				// Add dummy config file to verify they are loaded properly when building the extension
				await writeFile(resolve(testExtensionPath, configFileName), getConfigFileContent(configFileName));

				// Build extension
				await execa('node', ['../cli.js', 'build'], { cwd: testExtensionPath });

				if (extensionType === 'operation') {
					expect(existsSync(resolve(testExtensionPath, 'dist', 'api.js'))).toBe(true);
					expect(existsSync(resolve(testExtensionPath, 'dist', 'app.js'))).toBe(true);
				} else {
					expect(existsSync(resolve(testExtensionPath, 'dist', 'index.js'))).toBe(true);
				}
			}
		},
		// Bump up timeout duration as the build process can take slightly longer to complete
		30_000,
	);

	test('should keep Tiptap external in a richtext build', async () => {
		const currentTime = Date.now();

		for (const language of EXTENSION_LANGUAGES) {
			const testExtensionPath = `${TEST_PREFIX}-init-richtext-${language}-${currentTime}`;

			await create('richtext', testExtensionPath, { language });

			const { devDependencies } = await readJson(resolve(testExtensionPath, 'package.json'));

			expect(devDependencies).toHaveProperty('@tiptap/core');

			await execa('node', ['../cli.js', 'build'], { cwd: testExtensionPath });

			const output = await readFile(resolve(testExtensionPath, 'dist', 'index.js'), 'utf8');

			expect(output).toMatch(/from\s*["']@tiptap\/core["']/);
		}
	}, 60_000);

	test('should add a richtext entry to a bundle and keep Tiptap external', async () => {
		const testExtensionPath = `${TEST_PREFIX}-add-richtext-${Date.now()}`;

		await create('bundle', testExtensionPath, {});

		prompt.mockResolvedValueOnce({ type: 'richtext', name: 'my-richtext', language: 'typescript' });

		const cwd = process.cwd();

		try {
			process.chdir(testExtensionPath);
			await add({});
		} finally {
			process.chdir(cwd);
		}

		const manifest = await readJson(resolve(testExtensionPath, 'package.json'));

		expect(manifest['directus:extension'].entries).toContainEqual({
			type: 'richtext',
			name: 'my-richtext',
			source: 'src/my-richtext/index.ts',
		});

		expect(manifest['directus:extension'].host).toBe('^12.6.0');
		expect(manifest.devDependencies).toHaveProperty('@tiptap/core');

		await execa('node', ['../cli.js', 'build'], { cwd: testExtensionPath });

		const output = await readFile(resolve(testExtensionPath, 'dist', 'app.js'), 'utf8');

		expect(output).toMatch(/from\s*["']@tiptap\/core["']/);
	}, 60_000);
});

describe('validate extension', async () => {
	const testExtensionPath = `${TEST_PREFIX}-validate-${Date.now()}`;

	const runValidate = (check: string) =>
		execa('node', ['../cli.js', 'validate', '--check', check], { cwd: testExtensionPath });

	// Create extension
	await create('interface', testExtensionPath, { language: 'javascript' });

	test('built-code', async () => {
		// Needs to be built first
		await expect(runValidate('built-code')).rejects.toEqual(
			expect.objectContaining({ stderr: expect.stringContaining('No dist/index.js directory') }),
		);

		// Build extension
		await execa('node', ['../cli.js', 'build'], { cwd: testExtensionPath });

		// Should pass now
		await expect(runValidate('built-code')).resolves.toEqual(
			expect.objectContaining({ stderr: expect.stringContaining('Extension is valid') }),
		);
	});

	test('directus-config', async () => {
		// Should pass with initial, unmodified state
		await expect(runValidate('directus-config')).resolves.toEqual(
			expect.objectContaining({ stderr: expect.stringContaining('Extension is valid') }),
		);
	});

	test('license', async () => {
		// License needs to be defined by hand first
		await expect(runValidate('license')).rejects.toEqual(
			expect.objectContaining({ stderr: expect.stringContaining('[Error] license: No license defined') }),
		);

		// Add license field
		const packageJsonPath = resolve(testExtensionPath, 'package.json');
		const packageJson = await readJson(packageJsonPath);
		packageJson.license = 'MIT';
		await writeJson(packageJsonPath, packageJson);

		// Should pass now
		await expect(runValidate('license')).resolves.toEqual(
			expect.objectContaining({ stderr: expect.stringContaining('Extension is valid') }),
		);
	});

	test('readme', async () => {
		// Readme needs to be created by hand first
		await expect(runValidate('readme')).rejects.toEqual(
			expect.objectContaining({ stderr: expect.stringContaining('[Error] readme: No readme file found') }),
		);

		// Create readme
		const readmePath = resolve(testExtensionPath, 'readme.md');
		await writeFile(readmePath, '# My Awesome Extension');

		// Should pass now
		await expect(runValidate('readme')).resolves.toEqual(
			expect.objectContaining({ stderr: expect.stringContaining('Extension is valid') }),
		);
	});
}, 30_000); // Bump up timeout duration as the build process can take slightly longer to complete
