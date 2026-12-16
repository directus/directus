import { useEnv } from '@directus/env';
import { toBoolean } from '@directus/utils';
import getDatabase from '../../database/index.js';
import { getPublicUrlProblem } from '../../utils/url.js';

/** The only OAuth scope for MCP access. Used in JWT claims, discovery metadata, and scope validation. */
export const MCP_ACCESS_SCOPE = 'mcp:access';

const MCP_OAUTH_SETTING_TTL = 30_000;

let oauthSettingCache: { value: boolean; expires: number } | null = null;
let oauthSettingPending: Promise<boolean> | null = null;
let oauthSettingGeneration = 0;

/**
 * Whether MCP OAuth can run under the current environment: MCP and MCP OAuth must both be on, and PUBLIC_URL must be
 * valid for OAuth metadata and redirects.
 */
export function isMcpOAuthEnvEnabled(): boolean {
	const env = useEnv();
	return env.MCP_ENABLED === true && env.MCP_OAUTH_ENABLED === true && getPublicUrlProblem(env.PUBLIC_URL) === null;
}

/**
 * Whether the project has MCP and MCP OAuth on. Cached briefly: only decides the shape of an /mcp 401, never access.
 */
export async function isMcpOAuthSettingOn(): Promise<boolean> {
	if (oauthSettingCache && oauthSettingCache.expires > Date.now()) return oauthSettingCache.value;

	const generation = oauthSettingGeneration;

	oauthSettingPending ??= getDatabase()('directus_settings')
		.select('mcp_enabled', 'mcp_oauth_enabled')
		.first()
		.then((row) => {
			const value = toBoolean(row?.mcp_enabled) && toBoolean(row?.mcp_oauth_enabled);

			if (generation === oauthSettingGeneration) {
				oauthSettingCache = { value, expires: Date.now() + MCP_OAUTH_SETTING_TTL };
			}

			return value;
		})
		.catch(() => false)
		.finally(() => {
			if (generation === oauthSettingGeneration) {
				oauthSettingPending = null;
			}
		});

	return oauthSettingPending;
}

export function clearMcpOAuthSettingCache(): void {
	oauthSettingGeneration += 1;
	oauthSettingCache = null;
	oauthSettingPending = null;
}

/**
 * Canonical MCP resource and discovery URLs derived from PUBLIC_URL.
 */
export function getMcpUrls(): { issuerUrl: string; resourceUrl: string; metadataUrl: string } {
	const { PUBLIC_URL } = useEnv();
	const base = PUBLIC_URL.replace(/\/+$/, '');

	return {
		issuerUrl: base || '/',
		resourceUrl: `${base}/mcp`,
		metadataUrl: `${base}/.well-known/oauth-protected-resource/mcp`,
	};
}

/** Check if a request path targets the concrete MCP endpoint. */
export function isMcpPath(path: string): boolean {
	return path === '/mcp' || path === '/mcp/';
}

/**
 * RFC 6750 / RFC 9728 WWW-Authenticate header for MCP OAuth responses.
 */
export function buildMcpWWWAuthenticateHeader(metadataUrl: string, error?: string): string {
	let header = `Bearer resource_metadata="${metadataUrl}", scope="${MCP_ACCESS_SCOPE}"`;
	if (error) header += `, error="${error}"`;
	return header;
}
