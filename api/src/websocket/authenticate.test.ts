import { InvalidCredentialsError } from '@directus/errors';
import type { Accountability } from '@directus/types';
import type { Mock } from 'vitest';
import { describe, expect, test, vi } from 'vitest';
import emitter from '../emitter.js';
import { getAccountabilityForToken } from '../utils/get-accountability-for-token.js';
import { authenticateConnection, authenticationSuccess } from './authenticate.js';
import type { WebSocketAuthMessage } from './messages.js';
import { getExpiresAtForToken } from './utils/get-expires-at-for-token.js';

vi.mock('../utils/get-accountability-for-token', () => ({
	getAccountabilityForToken: vi.fn().mockReturnValue({
		role: null, // minimum viable accountability
	} as Accountability),
}));

vi.mock('../emitter');

vi.mock('../utils/get-permissions', () => ({
	getPermissions: vi.fn(),
}));

vi.mock('./utils/get-expires-at-for-token', () => ({
	getExpiresAtForToken: vi.fn(),
}));

vi.mock('../utils/get-schema');

vi.mock('../services/authentication', () => ({
	AuthenticationService: vi.fn(function () {
		return {
			login: vi.fn().mockReturnValue({ accessToken: '123', refreshToken: 'refresh', expires: 123456 }),
			refresh: vi.fn().mockReturnValue({ accessToken: '456', refreshToken: 'refresh' }),
		};
	}),
}));

vi.mock('../database');

describe('authenticateConnection', () => {
	test('Success with email/password', async () => {
		const TIMESTAMP = 123456789;
		(getExpiresAtForToken as Mock).mockReturnValue(TIMESTAMP);

		const result = await authenticateConnection({
			type: 'auth',
			email: 'email',
			password: 'password',
		} as WebSocketAuthMessage);

		expect(result).toStrictEqual({
			accountability: { role: null },
			expires_at: TIMESTAMP,
			refresh_token: 'refresh',
		});
	});

	test('Success with refresh_token', async () => {
		const TIMESTAMP = 987654;
		(getExpiresAtForToken as Mock).mockReturnValue(TIMESTAMP);

		const result = await authenticateConnection({
			type: 'auth',
			refresh_token: 'refresh_token',
		} as WebSocketAuthMessage);

		expect(result).toStrictEqual({
			accountability: { role: null },
			expires_at: TIMESTAMP,
			refresh_token: 'refresh',
		});
	});

	test('Success with access_token', async () => {
		const TIMESTAMP = 456987;
		(getExpiresAtForToken as Mock).mockReturnValue(TIMESTAMP);

		const result = await authenticateConnection({
			type: 'auth',
			access_token: 'access_token',
		} as WebSocketAuthMessage);

		expect(result).toStrictEqual({
			accountability: { role: null },
			expires_at: TIMESTAMP,
			refresh_token: undefined,
		});
	});

	test('Ignores a non-string access_token alongside a refresh_token', async () => {
		const TIMESTAMP = 987654;
		(getExpiresAtForToken as Mock).mockReturnValue(TIMESTAMP);

		await authenticateConnection({
			type: 'auth',
			refresh_token: 'refresh_token',
			access_token: 42,
		} as unknown as WebSocketAuthMessage);

		expect(getAccountabilityForToken).toHaveBeenLastCalledWith('456', expect.anything());
	});

	test('Ignores a non-string refresh_token alongside an access_token', async () => {
		const TIMESTAMP = 987654;
		(getExpiresAtForToken as Mock).mockReturnValue(TIMESTAMP);

		const result = await authenticateConnection({
			type: 'auth',
			access_token: 'access_token',
			refresh_token: 42,
		} as unknown as WebSocketAuthMessage);

		// A refreshed session would have put its own token here
		expect(result).toStrictEqual({
			accountability: { role: null },
			expires_at: TIMESTAMP,
			refresh_token: undefined,
		});
	});

	test('Fails on a non-string refresh_token with no other credential', async () => {
		await expect(() =>
			authenticateConnection({
				type: 'auth',
				refresh_token: 42,
			} as unknown as WebSocketAuthMessage),
		).rejects.toThrow('Authentication failed.');
	});

	test('Short-circuits when authenticate filter is used', async () => {
		const TIMESTAMP = 456987;
		(getExpiresAtForToken as Mock).mockReturnValue(TIMESTAMP);

		const customAccountability = { admin: true };

		vi.mocked(emitter.emitFilter).mockResolvedValueOnce(customAccountability);

		const { accountability } = await authenticateConnection({
			type: 'auth',
			access_token: 'access_token',
		} as WebSocketAuthMessage);

		expect(accountability).toEqual(customAccountability);
	});

	test('Failure token expired', async () => {
		(getAccountabilityForToken as Mock).mockImplementation(() => {
			throw new InvalidCredentialsError();
		});

		await expect(() =>
			authenticateConnection({
				type: 'auth',
				access_token: 'expired',
			} as WebSocketAuthMessage),
		).rejects.toThrow('Authentication failed.');
	});

	test('Failure authentication failed', async () => {
		await expect(() =>
			authenticateConnection({
				type: 'auth',
				access_token: '',
			} as WebSocketAuthMessage),
		).rejects.toThrow('Authentication failed.');
	});
});

describe('authenticateConnection - OAuth guard', () => {
	test('WebSocket connect with regular bearer token succeeds', async () => {
		(getAccountabilityForToken as Mock).mockResolvedValueOnce({
			role: 'some-role',
			user: 'some-user',
		} as Accountability);

		const result = await authenticateConnection({
			type: 'auth',
			access_token: 'regular-token',
		} as WebSocketAuthMessage);

		expect(result.accountability).toMatchObject({ role: 'some-role' });
	});

	test('WebSocket connect with OAuth bearer token is rejected', async () => {
		(getAccountabilityForToken as Mock).mockResolvedValueOnce({
			role: 'some-role',
			user: 'some-user',
			oauth: { client: 'my-mcp-client', scopes: ['mcp:access'], aud: ['https://example.com/mcp'] },
		} as Accountability);

		await expect(() =>
			authenticateConnection({
				type: 'auth',
				access_token: 'oauth-token',
			} as WebSocketAuthMessage),
		).rejects.toThrow('Authentication failed.');
	});
});

describe('authenticationSuccess', () => {
	test('without uid', async () => {
		const result = authenticationSuccess();
		expect(result).toBe('{"type":"auth","status":"ok"}');
	});

	test('with uid', async () => {
		const result = authenticationSuccess('123456');
		expect(result).toBe('{"type":"auth","status":"ok","uid":"123456"}');
	});
});
