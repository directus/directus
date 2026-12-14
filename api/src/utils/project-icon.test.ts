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

function mockSettings(settings: { project_color?: string | null; public_favicon?: string | null }) {
	vi.mocked(getDatabase).mockReturnValue({
		select: () => ({ from: () => ({ first: async () => settings }) }),
	} as any);
}

function mockFavicon(contents: Buffer) {
	getAsset.mockResolvedValue({
		file: { id: 'favicon-id', filesize: contents.length, modified_on: `upload-${++uploads}` },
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
		getAsset.mockRejectedValue(new Error('too large to transform'));

		const { png } = await requestFavicon();

		expect(await pixel(png, 10, 32)).toEqual([0x65, 0x43, 0x21]);
	});

	test('passes database errors on', async () => {
		vi.mocked(getDatabase).mockImplementation(() => {
			throw new Error('down');
		});

		const { next } = await requestFavicon();

		expect(next).toHaveBeenCalledWith(expect.any(Error));
	});
});
