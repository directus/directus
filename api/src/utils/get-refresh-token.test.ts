import { InvalidPayloadError } from '@directus/errors';
import type { Request } from 'express';
import jwt from 'jsonwebtoken';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { getRefreshToken } from './get-refresh-token.js';

vi.mock('@directus/env', () => ({
	useEnv: vi.fn().mockReturnValue({
		SECRET: 'super-secure-secret',
		REFRESH_TOKEN_COOKIE_NAME: 'directus_refresh_token',
		SESSION_COOKIE_NAME: 'directus_session_token',
	}),
}));

const signSession = (session: unknown) =>
	jwt.sign({ session, role: '123-456-789', app_access: false, admin_access: false }, 'super-secure-secret', {
		issuer: 'directus',
	});

/** Values a client can smuggle past Express/cookie-parser in place of a string token */
const nonStrings: [unknown][] = [
	[42],
	[-7],
	[0],
	[true],
	[['a', 'b']],
	[{ nested: 'value' }],
	[null],
	[undefined],
	[''],
];

const mockRequest = (cookies: Record<string, unknown> = {}) => ({ cookies }) as unknown as Request;

beforeEach(() => {
	vi.clearAllMocks();
});

describe('json mode', () => {
	test('returns the payload token', () => {
		expect(getRefreshToken(mockRequest(), 'json', 'a-refresh-token')).toBe('a-refresh-token');
	});

	test.each(nonStrings)('rejects the non-string payload token %j', (payloadToken) => {
		expect(() => getRefreshToken(mockRequest(), 'json', payloadToken)).toThrow(InvalidPayloadError);
	});

	test('ignores the cookies', () => {
		const req = mockRequest({ directus_refresh_token: 'cookie-token' });
		expect(() => getRefreshToken(req, 'json', undefined)).toThrow(InvalidPayloadError);
	});
});

describe('cookie mode', () => {
	test('returns the refresh token cookie', () => {
		const req = mockRequest({ directus_refresh_token: 'cookie-token' });
		expect(getRefreshToken(req, 'cookie', undefined)).toBe('cookie-token');
	});

	test.each(nonStrings)('rejects the non-string refresh token cookie %j', (cookie) => {
		const req = mockRequest({ directus_refresh_token: cookie });
		expect(() => getRefreshToken(req, 'cookie', undefined)).toThrow(InvalidPayloadError);
	});

	test('ignores the payload token', () => {
		expect(() => getRefreshToken(mockRequest(), 'cookie', 'payload-token')).toThrow(InvalidPayloadError);
	});
});

describe('session mode', () => {
	test('returns the session claim of the session cookie', () => {
		const req = mockRequest({ directus_session_token: signSession('a-session-id') });
		expect(getRefreshToken(req, 'session', undefined)).toBe('a-session-id');
	});

	test.each(nonStrings)('rejects the non-string session claim %j', (session) => {
		const req = mockRequest({ directus_session_token: signSession(session) });
		expect(() => getRefreshToken(req, 'session', undefined)).toThrow(InvalidPayloadError);
	});

	test('rejects a session cookie that is not a Directus JWT', () => {
		const req = mockRequest({ directus_session_token: 'not-a-jwt' });
		expect(() => getRefreshToken(req, 'session', undefined)).toThrow(InvalidPayloadError);
	});
});

test('rejects when there is no request', () => {
	expect(() => getRefreshToken(undefined, 'cookie', undefined)).toThrow(InvalidPayloadError);
});

test('rejects when the request carries no cookies', () => {
	expect(() => getRefreshToken({} as Request, 'cookie', undefined)).toThrow(InvalidPayloadError);
});
