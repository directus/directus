import { useEnv } from '@directus/env';
import { InvalidPayloadError } from '@directus/errors';
import type { Request } from 'express';
import type { AuthenticationMode } from '../types/auth.js';
import { getSecret } from './get-secret.js';
import isDirectusJWT from './is-directus-jwt.js';
import { verifyAccessJWT } from './jwt.js';

/**
 * Resolve the refresh token for the given mode, from the request payload in `json` mode or from the
 * relevant cookie otherwise.
 *
 * Throws unless the resolved value is a non-empty string, so a non-string can never reach the
 * session lookups in `AuthenticationService`.
 *
 * @param payloadToken The caller supplied token, used in `json` mode. `req.body.refresh_token` over
 * REST, the `refresh_token` argument over GraphQL.
 */
export function getRefreshToken(req: Request | undefined, mode: AuthenticationMode, payloadToken: unknown): string {
	const { REFRESH_TOKEN_COOKIE_NAME, SESSION_COOKIE_NAME } = useEnv();

	let token: unknown;

	if (mode === 'json') {
		token = payloadToken;
	} else if (mode === 'cookie') {
		token = req?.cookies?.[REFRESH_TOKEN_COOKIE_NAME];
	} else if (mode === 'session') {
		const sessionToken = req?.cookies?.[SESSION_COOKIE_NAME];

		if (isDirectusJWT(sessionToken)) {
			const payload = verifyAccessJWT(sessionToken, getSecret());
			token = payload.session;
		}
	}

	if (typeof token !== 'string' || !token) {
		throw new InvalidPayloadError({
			reason: `The refresh token is required in either the payload or cookie`,
		});
	}

	return token;
}
