import { useEnv } from '@directus/env';
import { ForbiddenError, InvalidCredentialsError } from '@directus/errors';
import { Router } from 'express';
import { DirectusMCP } from '../../ai/mcp/index.js';
import { useLogger } from '../../logger/index.js';
import checkIsLocked from '../../middleware/is-locked.js';
import { SettingsService } from '../../services/settings.js';
import asyncHandler from '../../utils/async-handler.js';
import { getProjectIconPng } from '../../utils/project-icon.js';

const router = Router();

router.use(checkIsLocked('mcp'));

const mcpHandler = asyncHandler(async (req, res) => {
	const env = useEnv();

	const settings = new SettingsService({
		schema: req.schema,
	});

	const {
		project_name,
		project_descriptor,
		project_url,
		mcp_enabled,
		mcp_oauth_enabled,
		mcp_allow_deletes,
		mcp_prompts_collection,
		mcp_system_prompt,
		mcp_system_prompt_enabled,
	} = await settings.readSingleton({
		fields: [
			'project_name',
			'project_descriptor',
			'project_url',
			'mcp_enabled',
			'mcp_oauth_enabled',
			'mcp_allow_deletes',
			'mcp_prompts_collection',
			'mcp_system_prompt',
			'mcp_system_prompt_enabled',
		],
	});

	if (!mcp_enabled) {
		throw new ForbiddenError({ reason: 'MCP must be enabled' });
	}

	const oauthEnabled = env.MCP_OAUTH_ENABLED === true && mcp_oauth_enabled === true;

	if (req.accountability?.oauth && !oauthEnabled) {
		throw new ForbiddenError({ reason: 'MCP OAuth must be enabled' });
	}

	const isAuthenticated = Boolean(
		req.accountability?.user || req.accountability?.role || req.accountability?.admin === true,
	);

	// Without OAuth, don't send anonymous clients to OAuth discovery they can't use
	if (!oauthEnabled && !isAuthenticated) {
		throw new InvalidCredentialsError();
	}

	const icon =
		req.method === 'POST' && isAuthenticated && isServerInfoRequest(req.body)
			? await loadProjectIconForMcp()
			: undefined;

	const mcp = new DirectusMCP({
		project: {
			name: project_name,
			descriptor: project_descriptor,
			url: project_url,
			icon,
		},
		promptsCollection: mcp_prompts_collection,
		allowDeletes: mcp_allow_deletes,
		systemPromptEnabled: mcp_system_prompt_enabled,
		systemPrompt: mcp_system_prompt,
	});

	await mcp.handleRequest(req, res);
});

router.get('/', mcpHandler);

router.post('/', mcpHandler);

const MCP_ICON_TIMEOUT_MS = 2_000;

async function loadProjectIconForMcp(): Promise<Buffer | undefined> {
	let timer: ReturnType<typeof setTimeout> | undefined;

	const iconPromise = getProjectIconPng().catch((error) => {
		useLogger().warn(error, 'Could not load project icon for MCP server info');
		return undefined;
	});

	try {
		return await Promise.race([
			iconPromise,
			new Promise<undefined>((resolve) => {
				timer = setTimeout(() => {
					useLogger().warn('Timed out loading project icon for MCP server info');
					resolve(undefined);
				}, MCP_ICON_TIMEOUT_MS);

				timer.unref?.();
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

function isServerInfoRequest(body: unknown): boolean {
	if (Array.isArray(body)) {
		return body.some((item) => isServerInfoRequest(item));
	}

	if (typeof body !== 'object' || body === null) {
		return false;
	}

	const method = (body as { method?: unknown }).method;
	return method === 'initialize' || method === 'server/discover';
}

export default router;
