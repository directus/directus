import { InvalidTokenError } from '@directus/errors';
import type { Request, Response } from 'express';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import extractToken from './extract-token.js';
import '../types/express.d.ts';

vi.mock('@directus/env', () => ({
	useEnv: vi.fn().mockReturnValue({ SESSION_COOKIE_NAME: 'directus_session_token' }),
}));

let mockRequest: Partial<Request & { token?: string; tokenSource?: string | null }>;
let mockResponse: Partial<Response>;
const nextFunction = vi.fn();

beforeEach(() => {
	mockRequest = {};
	mockResponse = {};
	vi.clearAllMocks();
});

test('Token from query', () => {
	mockRequest = {
		query: {
			access_token: 'test',
		},
	};

	extractToken(mockRequest as Request, mockResponse as Response, nextFunction);
	expect(mockRequest.token).toBe('test');
	expect(nextFunction).toBeCalledTimes(1);
});

test('Token from Authorization header (capitalized)', () => {
	mockRequest = {
		headers: {
			authorization: 'Bearer test',
		},
	};

	extractToken(mockRequest as Request, mockResponse as Response, nextFunction);
	expect(mockRequest.token).toBe('test');
	expect(nextFunction).toBeCalledTimes(1);
});

test('Token from Authorization header (lowercase)', () => {
	mockRequest = {
		headers: {
			authorization: 'bearer test',
		},
	};

	extractToken(mockRequest as Request, mockResponse as Response, nextFunction);
	expect(mockRequest.token).toBe('test');
	expect(nextFunction).toBeCalledTimes(1);
});

test('Ignore the token if authorization header is too many parts', () => {
	mockRequest = {
		headers: {
			authorization: 'bearer test what another one',
		},
	};

	extractToken(mockRequest as Request, mockResponse as Response, nextFunction);
	expect(mockRequest.token).toBeNull();
	expect(nextFunction).toBeCalledTimes(1);
});

test('Null if no token passed', () => {
	extractToken(mockRequest as Request, mockResponse as Response, nextFunction);
	expect(mockRequest.token).toBeNull();
	expect(nextFunction).toBeCalledTimes(1);
});

test.each([[['a', 'b']], [{ nested: 'value' }]])('Reject the non-string query access_token %j', (accessToken) => {
	mockRequest = { query: { access_token: accessToken } as Request['query'] };

	expect(() => extractToken(mockRequest as Request, mockResponse as Response, nextFunction)).toThrow(InvalidTokenError);

	expect(nextFunction).not.toBeCalled();
});

test('Ignore the empty query access_token', () => {
	mockRequest = { query: { access_token: '' }, cookies: { directus_session_token: 'cookie-token' } };

	extractToken(mockRequest as Request, mockResponse as Response, nextFunction);

	expect(mockRequest.token).toBe('cookie-token');
	expect(mockRequest.tokenSource).toBe('cookie');
	expect(nextFunction).toBeCalledTimes(1);
});

/*
 * Unlike the query parameter, a malformed session cookie is ignored rather than rejected. The
 * browser replays it on every request, and `authenticate` only clears it after `extractToken` has
 * run, so throwing here would lock the user out until they clear their cookies by hand.
 */
test.each([[42], [['a', 'b']], [{ nested: 'value' }]])('Ignore the non-string session cookie %j', (sessionCookie) => {
	mockRequest = { cookies: { directus_session_token: sessionCookie } };

	expect(() => extractToken(mockRequest as Request, mockResponse as Response, nextFunction)).not.toThrow();

	expect(mockRequest.token).toBeNull();
	expect(mockRequest.tokenSource).toBeNull();
	expect(nextFunction).toBeCalledTimes(1);
});

test('Non-string query access_token is rejected before the RFC6750 multi-method rule', () => {
	mockRequest = {
		query: { access_token: ['a', 'b'] } as Request['query'],
		headers: { authorization: 'Bearer header-token' },
	};

	expect(() => extractToken(mockRequest as Request, mockResponse as Response, nextFunction)).toThrow(InvalidTokenError);

	expect(mockRequest.token).toBeUndefined();
	expect(nextFunction).not.toBeCalled();
});

describe('tokenSource', () => {
	test('is "query" when access_token in query string', () => {
		mockRequest = { query: { access_token: 'test' } };
		extractToken(mockRequest as Request, mockResponse as Response, nextFunction);
		expect(mockRequest.tokenSource).toBe('query');
	});

	test('is "header" when Authorization: Bearer present', () => {
		mockRequest = { headers: { authorization: 'Bearer test' } };
		extractToken(mockRequest as Request, mockResponse as Response, nextFunction);
		expect(mockRequest.tokenSource).toBe('header');
	});

	test('is "cookie" when session cookie present and no header/query', () => {
		mockRequest = { cookies: { directus_session_token: 'test' } };
		extractToken(mockRequest as Request, mockResponse as Response, nextFunction);
		expect(mockRequest.tokenSource).toBe('cookie');
	});

	test('header bearer token takes precedence over session cookie', () => {
		mockRequest = {
			cookies: { directus_session_token: 'cookie-token' },
			headers: { authorization: 'Bearer header-token' },
		};

		extractToken(mockRequest as Request, mockResponse as Response, nextFunction);

		expect(mockRequest.token).toBe('header-token');
		expect(mockRequest.tokenSource).toBe('header');
	});

	test('query access_token takes precedence over session cookie', () => {
		mockRequest = {
			cookies: { directus_session_token: 'cookie-token' },
			query: { access_token: 'query-token' },
		};

		extractToken(mockRequest as Request, mockResponse as Response, nextFunction);

		expect(mockRequest.token).toBe('query-token');
		expect(mockRequest.tokenSource).toBe('query');
	});

	test('is null when no token present', () => {
		mockRequest = {};
		extractToken(mockRequest as Request, mockResponse as Response, nextFunction);
		expect(mockRequest.tokenSource).toBeNull();
	});

	test('RFC6750 multi-method rejection still works (query + header)', () => {
		mockRequest = {
			query: { access_token: 'test' },
			headers: { authorization: 'Bearer test' },
		};

		expect(() => extractToken(mockRequest as Request, mockResponse as Response, nextFunction)).toThrow();
	});
});
