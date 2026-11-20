import { describe, expect, test } from 'vitest';
import { WebSocketAuthMessage } from './messages.js';

const parse = (message: unknown) => WebSocketAuthMessage.safeParse(message).success;

describe('WebSocketAuthMessage', () => {
	test.each([
		[{ email: 'user@example.com', password: 'password' }],
		[{ refresh_token: 'refresh_token' }],
		[{ access_token: 'access_token' }],
	])('accepts %j as a credential', (credential) => {
		expect(parse({ type: 'auth', ...credential })).toBe(true);
		expect(parse({ type: 'auth', uid: 1, ...credential })).toBe(true);
		expect(parse({ type: 'auth', uid: 'client-1', ...credential })).toBe(true);
	});

	test.each([[42], [['token']], [{ token: 'value' }]])('rejects the non-string access_token %j', (accessToken) => {
		expect(parse({ type: 'auth', access_token: accessToken })).toBe(false);
		expect(parse({ type: 'auth', refresh_token: 'refresh_token', access_token: accessToken })).toBe(false);

		expect(parse({ type: 'auth', email: 'user@example.com', password: 'password', access_token: accessToken })).toBe(
			false,
		);
	});

	test.each([[42], [['token']], [{ token: 'value' }]])('rejects the non-string refresh_token %j', (refreshToken) => {
		expect(parse({ type: 'auth', refresh_token: refreshToken })).toBe(false);
		expect(parse({ type: 'auth', access_token: 'access_token', refresh_token: refreshToken })).toBe(false);

		expect(parse({ type: 'auth', email: 'user@example.com', password: 'password', refresh_token: refreshToken })).toBe(
			false,
		);
	});

	test('accepts more than one string credential', () => {
		expect(parse({ type: 'auth', refresh_token: 'refresh_token', access_token: 'access_token' })).toBe(true);
	});

	test('passes unknown keys through for the websocket.authenticate filter', () => {
		expect(WebSocketAuthMessage.parse({ type: 'auth', access_token: 'access_token', custom: 'value' })).toMatchObject({
			custom: 'value',
		});
	});

	test('rejects a message with no credential', () => {
		expect(parse({ type: 'auth' })).toBe(false);
		expect(parse({ type: 'auth', uid: 1 })).toBe(false);
	});
});
