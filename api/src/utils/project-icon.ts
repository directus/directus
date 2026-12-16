import { buffer } from 'node:stream/consumers';
import type { Transformation } from '@directus/types';
import type { RequestHandler } from 'express';
import sharp from 'sharp';
import getDatabase from '../database/index.js';
import { useLogger } from '../logger/index.js';
import { AssetsService } from '../services/assets.js';
import { getSharpInstance } from '../services/files/lib/get-sharp-instance.js';
import { getSchema } from './get-schema.js';

const DEFAULT_COLOR = '#6644FF';

const ICON_RESIZE = { width: 64, height: 64, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } } as const;

const ICON_TRANSFORMS: Transformation[] = [
	['resize', ICON_RESIZE],
	['toFormat', 'png'],
];

// Same mark as the app favicon (app/src/utils/generate-favicon.ts)
const DIRECTUS_LOGO_PATH =
	'M143.122 109.533c-.663-.167-1.216-.334-1.715-.557a3.945 3.945 0 01-1.216-.836c.332-2.952 0-5.514.276-8.411 1.106-11.253 8.132-7.688 14.439-9.526 3.928-1.114 7.855-3.398 8.851-8.078-4.315-5.069-9.128-9.526-14.383-13.314-17.094-12.255-39.444-17.157-59.747-13.76a30.762 30.762 0 0013.428 12.535s-5.502 0-10.218-3.548c-1.383.558-4.15 1.654-5.478 2.322 10.788 10.417 27.66 11.587 39.776 2.228-.055.112-1.107 1.727-2.379 8.468-2.821 14.372-10.954 13.258-21.022 9.637-20.911-7.631-32.418-.557-42.873-15.04a9.73 9.73 0 00-4.924 8.467c0 3.621 1.992 6.685 4.868 8.356 1.57-2.098 2.275-2.695 5.014-2.695-4.239 2.42-4.737 4.533-6.563 10.382-2.213 7.075-1.272 14.317-11.617 16.211-5.477.279-5.366 4.011-7.358 9.582-2.489 7.242-5.808 10.139-12.281 16.99 2.655 3.231 5.421 3.621 8.243 2.451 5.808-2.45 10.29-10.027 14.494-14.929 4.702-5.46 15.988-3.12 24.507-8.467 5.864-3.622 8.74-8.524 4.868-16.824 2.49 2.785 3.983 6.295 4.204 10.027 9.848-1.28 23.014 10.807 35.019 12.813-1.217-1.56-2.213-3.231-2.932-4.958-1.383-3.342-1.826-6.406-1.55-9.08 1.107 6.629 7.746 15.152 18.423 15.932 2.71.223 5.697-.112 8.795-1.058 3.707-1.115 7.137-2.563 11.23-1.783 3.043.557 5.864 2.117 7.635 4.735 2.655 3.9 8.464 4.735 11.064-.056-5.864-15.43-22.018-16.433-28.878-18.216z';

function getProjectIconSvg(color: string | null | undefined): string {
	// The color lands in SVG markup, so only accept plain hex values
	const fill = color && /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color) ? color : DEFAULT_COLOR;

	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><circle cx="100" cy="100" r="100" fill="${fill}"/><path d="${DIRECTUS_LOGO_PATH}" fill="#FFF"/></svg>`;
}

const ICON_CACHE_TTL_MS = 60_000;

let cached: { key: string; png: Buffer; expiresAt: number } | undefined;
let inFlight: { promise: Promise<Buffer>; startedAt: number } | undefined;
let generation = 0;

/**
 * The project icon as a 64px PNG, the format every MCP client and favicon reader accepts. Uses the custom favicon
 * from Settings → Appearance when set (already public, like the app's own favicon), otherwise the Directus mark in
 * the project color.
 */
export async function getProjectIconPng(): Promise<Buffer> {
	const now = Date.now();

	if (cached && now < cached.expiresAt) {
		return cached.png;
	}

	if (!inFlight || now - inFlight.startedAt >= ICON_CACHE_TTL_MS) {
		const gen = ++generation;

		const current: { promise: Promise<Buffer>; startedAt: number } = {
			startedAt: now,
			promise: loadProjectIconPng(now, gen).finally(() => {
				if (inFlight === current) {
					inFlight = undefined;
				}
			}),
		};

		inFlight = current;
	}

	return inFlight.promise;
}

async function loadProjectIconPng(now: number, gen: number): Promise<Buffer> {
	const knex = getDatabase();
	const settings = await knex.select('project_color', 'public_favicon').from('directus_settings').first();
	const color: string | null = settings?.project_color ?? null;
	const faviconId: string | null = settings?.public_favicon ?? null;

	const fileMeta = faviconId
		? await knex.select('id', 'filesize', 'modified_on').from('directus_files').where({ id: faviconId }).first()
		: null;

	const modifiedOn = fileMeta?.modified_on instanceof Date ? fileMeta.modified_on.toISOString() : fileMeta?.modified_on;

	const key = fileMeta ? `file:${fileMeta.id}:${fileMeta.filesize}:${modifiedOn}:color:${color}` : `color:${color}`;

	if (cached?.key === key) {
		if (gen === generation) {
			cached.expiresAt = now + ICON_CACHE_TTL_MS;
		}

		return cached.png;
	}

	const favicon = fileMeta ? await getFavicon(fileMeta.id) : null;
	const png = (favicon && (await renderFavicon(favicon))) || (await renderMark(color));
	// A failed asset load may be transient (busy transform queue or storage outage), so retry after TTL
	const cacheKey = fileMeta && !favicon ? 'retry' : key;

	if (gen === generation) {
		cached = { key: cacheKey, png, expiresAt: now + ICON_CACHE_TTL_MS };
	}

	return png;
}

async function getFavicon(id: string): Promise<Buffer | null> {
	try {
		const service = new AssetsService({ knex: getDatabase(), schema: await getSchema() });

		const { stream, stat } = await service.getAsset(
			id,
			{ transformationParams: { transforms: ICON_TRANSFORMS } },
			undefined,
			true,
		);

		const input = await buffer(await stream());

		if (typeof stat?.size === 'number' && input.length !== stat.size) {
			throw new Error(`Incomplete favicon read: expected ${stat.size} bytes, got ${input.length}`);
		}

		return input;
	} catch (error) {
		useLogger().warn(error, 'Could not load the custom favicon for the project icon');
		return null;
	}
}

async function renderFavicon(input: Buffer): Promise<Buffer | null> {
	try {
		// Raster favicons arrive as a 64px PNG already. SVG, GIF, and ICO skip the asset transform, so size them here.
		const transformer = getSharpInstance().resize(ICON_RESIZE).png();

		transformer.end(input);

		return await transformer.toBuffer();
	} catch (error) {
		// Formats sharp can't read (like .ico) fall back to the generated mark
		useLogger().warn(error, 'Could not render the custom favicon as the project icon');
		return null;
	}
}

function renderMark(color: string | null): Promise<Buffer> {
	return sharp(Buffer.from(getProjectIconSvg(color)))
		.resize(64, 64)
		.png()
		.toBuffer();
}

/**
 * Serves the project icon at /favicon.ico. Claude shows a custom connector's icon from a favicon lookup on the
 * connector's root domain, so this only reaches Claude when Directus runs on its own root domain.
 */
export const faviconHandler: RequestHandler = async (_req, res, next) => {
	try {
		const png = await getProjectIconPng();

		res.set('Content-Type', 'image/png');
		res.set('Cache-Control', 'public, max-age=3600');
		res.send(png);
	} catch (error) {
		next(error);
	}
};
