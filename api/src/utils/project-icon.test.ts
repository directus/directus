import { Readable } from 'node:stream';
import sharp from 'sharp';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import getDatabase from '../database/index.js';
import { faviconHandler } from './project-icon.js';

const getAsset = vi.fn();

vi.mock('../database/index.js');
vi.mock('./get-schema.js', () => ({ getSchema: vi.fn().mockResolvedValue({}) }));

vi.mock('../services/assets.js', () => ({
	AssetsService: vi.fn(function () {
		return { getAsset };
	}),
}));

vi.mock('../logger/index.js', () => ({ useLogger: () => ({ warn: vi.fn() }) }));

let uploads = 0;
let now = 1_000_000;
let fileMeta: { id: string; filesize: number; modified_on: string | Date } | null = null;
const settingsQuery = vi.fn();

function mockSettings(settings: { project_color?: string | null; public_favicon?: string | null }) {
	settingsQuery.mockResolvedValue(settings);

	vi.mocked(getDatabase).mockReturnValue({
		select: () => ({
			from: (table: string) =>
				table === 'directus_settings' ? { first: settingsQuery } : { where: () => ({ first: async () => fileMeta }) },
		}),
	} as any);
}

function mockFavicon(contents: Buffer) {
	fileMeta = { id: 'favicon-id', filesize: contents.length, modified_on: `upload-${++uploads}` };

	getAsset.mockResolvedValue({
		file: fileMeta,
		stream: async () => Readable.from([contents]),
	});
}

async function requestFavicon() {
	const res = { set: vi.fn(), send: vi.fn() };
	const next = vi.fn();

	await faviconHandler({} as any, res as any, next);

	return { res, next, png: res.send.mock.calls[0]?.[0] as Buffer };
}

async function pixel(png: Buffer, left: number, top: number) {
	const { data } = await sharp(png)
		.extract({ left, top, width: 1, height: 1 })
		.raw()
		.toBuffer({ resolveWithObject: true });

	return [...data.subarray(0, 3)];
}

describe('faviconHandler', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		fileMeta = null;
		now += 120_000;
		vi.spyOn(Date, 'now').mockImplementation(() => now);
	});

	test('serves a 64px PNG in the project color', async () => {
		mockSettings({ project_color: '#E35169' });

		const { res, png } = await requestFavicon();

		expect(res.set).toHaveBeenCalledWith('Content-Type', 'image/png');
		expect(await sharp(png).metadata()).toMatchObject({ format: 'png', width: 64, height: 64 });
		expect(await pixel(png, 10, 32)).toEqual([0xe3, 0x51, 0x69]);
	});

	test('falls back to Directus purple without a valid project color', async () => {
		mockSettings({ project_color: '#FFF" onload="alert(1)' });

		const { png } = await requestFavicon();

		expect(await pixel(png, 10, 32)).toEqual([0x66, 0x44, 0xff]);
	});

	test('serves the custom favicon as a 64px PNG when one is set', async () => {
		mockSettings({ project_color: '#E35169', public_favicon: 'favicon-id' });

		const green = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#00FF00' } })
			.png()
			.toBuffer();

		mockFavicon(green);

		const { png } = await requestFavicon();

		expect(getAsset).toHaveBeenCalledWith(
			'favicon-id',
			{
				transformationParams: {
					transforms: [
						['resize', expect.objectContaining({ width: 64 })],
						['toFormat', 'png'],
					],
				},
			},
			undefined,
			true,
		);

		expect(await sharp(png).metadata()).toMatchObject({ format: 'png', width: 64, height: 64 });
		expect(await pixel(png, 32, 32)).toEqual([0x00, 0xff, 0x00]);
	});

	test('rasterizes an SVG favicon, which the asset transform passes through as is', async () => {
		mockSettings({ project_color: '#E35169', public_favicon: 'favicon-id' });

		mockFavicon(
			Buffer.from(
				'<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#0000FF"/></svg>',
			),
		);

		const { png } = await requestFavicon();

		expect(await sharp(png).metadata()).toMatchObject({ format: 'png', width: 64, height: 64 });
		expect(await pixel(png, 32, 32)).toEqual([0x00, 0x00, 0xff]);
	});

	test('falls back to the project color when the custom favicon is unreadable', async () => {
		mockSettings({ project_color: '#123456', public_favicon: 'favicon-id' });
		mockFavicon(Buffer.from('not an image'));

		const { png } = await requestFavicon();

		expect(await pixel(png, 10, 32)).toEqual([0x12, 0x34, 0x56]);
	});

	test('falls back to the project color when the favicon asset cannot be loaded', async () => {
		mockSettings({ project_color: '#654321', public_favicon: 'favicon-id' });
		fileMeta = { id: 'favicon-id', filesize: 1024, modified_on: `upload-${++uploads}` };
		getAsset.mockRejectedValue(new Error('too large to transform'));

		const { png } = await requestFavicon();

		expect(getAsset).toHaveBeenCalledTimes(1);
		expect(await pixel(png, 10, 32)).toEqual([0x65, 0x43, 0x21]);
	});

	test('serves cached icon within TTL without querying the database or assets', async () => {
		mockSettings({ project_color: '#E35169', public_favicon: 'favicon-id' });

		const green = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#00FF00' } })
			.png()
			.toBuffer();

		mockFavicon(green);

		const first = await requestFavicon();
		const second = await requestFavicon();

		expect(settingsQuery).toHaveBeenCalledTimes(1);
		expect(getAsset).toHaveBeenCalledTimes(1);
		expect(second.png).toBe(first.png);
	});

	test('skips asset fetch after TTL expires when settings and file metadata are unchanged', async () => {
		mockSettings({ project_color: '#E35169', public_favicon: 'favicon-id' });

		const green = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#00FF00' } })
			.png()
			.toBuffer();

		mockFavicon(green);

		const first = await requestFavicon();

		now += 60_000;

		const second = await requestFavicon();

		expect(settingsQuery).toHaveBeenCalledTimes(2);
		expect(getAsset).toHaveBeenCalledTimes(1);
		expect(second.png).toBe(first.png);
	});

	test('updates fallback mark when project color changes even with an unreadable custom favicon', async () => {
		mockSettings({ project_color: '#123456', public_favicon: 'favicon-id' });
		mockFavicon(Buffer.from('not an image'));

		const first = await requestFavicon();
		expect(await pixel(first.png, 10, 32)).toEqual([0x12, 0x34, 0x56]);

		mockSettings({ project_color: '#ABCDEF', public_favicon: 'favicon-id' });
		now += 60_000;

		const second = await requestFavicon();
		expect(await pixel(second.png, 10, 32)).toEqual([0xab, 0xcd, 0xef]);
	});

	test('retries custom favicon after TTL following a transient asset load failure', async () => {
		mockSettings({ project_color: '#123456', public_favicon: 'favicon-id' });

		const green = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#00FF00' } })
			.png()
			.toBuffer();

		mockFavicon(green);
		getAsset.mockRejectedValueOnce(new Error('storage temporarily unavailable'));

		const first = await requestFavicon();
		expect(await pixel(first.png, 10, 32)).toEqual([0x12, 0x34, 0x56]);

		now += 60_000;

		const second = await requestFavicon();
		expect(getAsset).toHaveBeenCalledTimes(2);
		expect(await pixel(second.png, 32, 32)).toEqual([0x00, 0xff, 0x00]);
	});

	test('deduplicates concurrent refreshes on cache miss', async () => {
		mockSettings({ project_color: '#E35169', public_favicon: 'favicon-id' });

		const green = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#00FF00' } })
			.png()
			.toBuffer();

		mockFavicon(green);

		const results = await Promise.all([requestFavicon(), requestFavicon(), requestFavicon()]);

		expect(getAsset).toHaveBeenCalledTimes(1);
		expect(results[1]!.png).toBe(results[0]!.png);
		expect(results[2]!.png).toBe(results[0]!.png);
	});

	test('invalidates cache when Date modified_on changes within the same second', async () => {
		mockSettings({ project_color: '#E35169', public_favicon: 'favicon-id' });

		const green = Buffer.from(
			'<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#00FF00"/></svg>',
		);

		const blue = Buffer.from(
			'<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#0000FF"/></svg>',
		);

		fileMeta = { id: 'favicon-id', filesize: green.length, modified_on: new Date('2026-12-16T10:30:00.100Z') };
		getAsset.mockResolvedValueOnce({ file: fileMeta, stream: async () => Readable.from([green]) });

		const first = await requestFavicon();
		expect(await pixel(first.png, 32, 32)).toEqual([0x00, 0xff, 0x00]);

		fileMeta = { id: 'favicon-id', filesize: blue.length, modified_on: new Date('2026-12-16T10:30:00.900Z') };
		getAsset.mockResolvedValueOnce({ file: fileMeta, stream: async () => Readable.from([blue]) });
		now += 60_000;

		const second = await requestFavicon();
		expect(await pixel(second.png, 32, 32)).toEqual([0x00, 0x00, 0xff]);
	});

	test('retries custom favicon after TTL following a transient stream read failure', async () => {
		mockSettings({ project_color: '#123456', public_favicon: 'favicon-id' });

		const green = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#00FF00' } })
			.png()
			.toBuffer();

		mockFavicon(green);

		getAsset.mockResolvedValueOnce({
			file: fileMeta,
			stream: async () => {
				throw new Error('storage read timed out');
			},
		});

		const first = await requestFavicon();
		expect(await pixel(first.png, 10, 32)).toEqual([0x12, 0x34, 0x56]);

		now += 60_000;

		const second = await requestFavicon();
		expect(getAsset).toHaveBeenCalledTimes(2);
		expect(await pixel(second.png, 32, 32)).toEqual([0x00, 0xff, 0x00]);
	});

	test('supersedes a stalled refresh after TTL without letting the late failure overwrite the newer icon', async () => {
		mockSettings({ project_color: '#123456', public_favicon: 'favicon-id' });
		fileMeta = { id: 'favicon-id', filesize: 100, modified_on: `upload-${++uploads}` };

		const gate = Promise.withResolvers<Readable>();
		const started = Promise.withResolvers<void>();

		getAsset.mockResolvedValueOnce({
			file: fileMeta,
			stream: () => {
				started.resolve();
				return gate.promise;
			},
		});

		const stalled = requestFavicon();
		await started.promise;

		mockSettings({ project_color: '#ABCDEF', public_favicon: null });
		now += 60_000;

		const fresh = await requestFavicon();
		expect(await pixel(fresh.png, 10, 32)).toEqual([0xab, 0xcd, 0xef]);

		gate.reject(new Error('late timeout'));
		await stalled;

		const afterLateFailure = await requestFavicon();
		expect(await pixel(afterLateFailure.png, 10, 32)).toEqual([0xab, 0xcd, 0xef]);
	});

	test('retries custom favicon after TTL following a truncated stream read', async () => {
		mockSettings({ project_color: '#123456', public_favicon: 'favicon-id' });

		const svg = Buffer.from(
			'<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#00FF00"/></svg>',
		);

		mockFavicon(svg);

		getAsset.mockResolvedValueOnce({
			file: fileMeta,
			stat: { size: svg.length },
			stream: async () => Readable.from([svg.subarray(0, 10)]),
		});

		const first = await requestFavicon();
		expect(await pixel(first.png, 10, 32)).toEqual([0x12, 0x34, 0x56]);

		now += 60_000;

		const second = await requestFavicon();
		expect(getAsset).toHaveBeenCalledTimes(2);
		expect(await pixel(second.png, 32, 32)).toEqual([0x00, 0xff, 0x00]);
	});

	test('passes database errors on', async () => {
		vi.mocked(getDatabase).mockImplementation(() => {
			throw new Error('down');
		});

		const { next } = await requestFavicon();

		expect(next).toHaveBeenCalledWith(expect.any(Error));
	});
});
