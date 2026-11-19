import { describe, expect, test } from 'vitest';
import { WebSocketAuthMessage } from './messages.js';

const parse = (message: unknown) => WebSocketAuthMessage.safeParse(message).success;

describe('WebSocketAuthMessage', () => {
	test.each([
		[{ email: 'user@example.com', password: 'password' }],
		[{ refresh_token: 'refresh_token' }],
		[{ access_token: 'access_token' }],
	])('accepts %j as the only credential', (credential) => {
		expect(parse({ type: 'auth', ...credential })).toBe(true);
		expect(parse({ type: 'auth', uid: 1, ...credential })).toBe(true);
		expect(parse({ type: 'auth', uid: 'client-1', ...credential })).toBe(true);
	});

	test.each([[42], [['token']], [{ token: 'value' }]])('rejects the non-string access_token %j', (accessToken) => {
		expect(parse({ type: 'auth', access_token: accessToken })).toBe(false);
		expect(parse({ type: 'auth', refresh_token: 'refresh_token', access_token: accessToken })).toBe(false);
	});

	test('rejects a message carrying more than one credential form', () => {
		expect(parse({ type: 'auth', refresh_token: 'refresh_token', access_token: 'access_token' })).toBe(false);

		expect(parse({ type: 'auth', email: 'user@example.com', password: 'password', access_token: 'access_token' })).toBe(
			false,
		);
	});

	test('rejects unknown keys alongside a valid credential', () => {
		expect(parse({ type: 'auth', access_token: 'access_token', unexpected: 'value' })).toBe(false);
	});

	test('rejects a message with no credential', () => {
		expect(parse({ type: 'auth' })).toBe(false);
		expect(parse({ type: 'auth', uid: 1 })).toBe(false);
	});
});
