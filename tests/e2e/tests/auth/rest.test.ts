import { randomUUID } from 'node:crypto';
import { authentication, createDirectus, createUser, readMe, rest, staticToken } from '@directus/sdk';
import { port } from '@utils/constants.js';
import { expect, test } from 'vitest';
import { expectJsonResponse, getSetCookies, toCookieHeader } from './mcp-oauth/utils.js';

const api = createDirectus<unknown>(`http://localhost:${port}`).with(rest()).with(staticToken('admin'));
const baseUrl = `http://localhost:${port}`;

async function postAuth(path: string, body: Record<string, unknown>, cookie?: string): Promise<Response> {
	return fetch(`${baseUrl}${path}`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			...(cookie ? { Cookie: cookie } : {}),
		},
		body: JSON.stringify(body),
	});
}

async function login(body: Record<string, unknown>): Promise<Response> {
	return postAuth('/auth/login', {
		email: 'admin@example.com',
		password: 'pw',
		...body,
	});
}

test('auth with token', async () => {
	const token = randomUUID();

	const user = await api.request(
		createUser({
			first_name: 'Test',
			last_name: 'User',
			email: `${randomUUID()}@test.com`,
			password: 'secret',
			token,
		}),
	);

	const auth = createDirectus<unknown>(`http://localhost:${port}`).with(rest()).with(staticToken(token));

	const me = await auth.request(readMe());

	expect(user.id).toBe(me.id);
});

test('auth with invalid token', async () => {
	const auth = createDirectus<unknown>(`http://localhost:${port}`).with(rest()).with(staticToken('invalid-token'));

	await expect(async () => await auth.request(readMe())).rejects.toThrowErrorMatchingInlineSnapshot(
		`[RequestError: Invalid user credentials.]`,
	);
});

test('auth with email & password', async () => {
	const email = `${randomUUID()}@test.com`;

	const user = await api.request(
		createUser({
			first_name: 'Test',
			last_name: 'User',
			email,
			password: 'secret',
		}),
	);

	const auth = createDirectus<unknown>(`http://localhost:${port}`).with(rest()).with(authentication());

	await auth.login({
		email,
		password: 'secret',
	});

	const me = await auth.request(readMe());

	expect(user.id).toBe(me.id);
});

test('json refresh and logout keep regular Directus refresh tokens working', async () => {
	const loginResponse = await login({});

	const loginBody = (await expectJsonResponse(loginResponse, 200)) as {
		data?: { access_token?: string; refresh_token?: string };
	};

	expect(loginBody.data?.access_token).toEqual(expect.any(String));
	expect(loginBody.data?.refresh_token).toEqual(expect.any(String));

	const refreshResponse = await postAuth('/auth/refresh', { refresh_token: loginBody.data!.refresh_token });

	const refreshBody = (await expectJsonResponse(refreshResponse, 200)) as {
		data?: { access_token?: string; refresh_token?: string };
	};

	expect(refreshBody.data?.access_token).toEqual(expect.any(String));
	expect(refreshBody.data?.refresh_token).toEqual(expect.any(String));
	expect(refreshBody.data?.refresh_token).not.toBe(loginBody.data?.refresh_token);

	const meResponse = await fetch(`${baseUrl}/users/me`, {
		headers: { Authorization: `Bearer ${refreshBody.data!.access_token}` },
	});

	await expectJsonResponse(meResponse, 200);

	const logoutResponse = await postAuth('/auth/logout', { refresh_token: refreshBody.data!.refresh_token });
	expect(logoutResponse.status).toBe(204);

	const afterLogoutRefresh = await postAuth('/auth/refresh', { refresh_token: refreshBody.data!.refresh_token });
	await expectJsonResponse(afterLogoutRefresh, 401);
});

test('cookie refresh and logout keep regular Directus refresh cookies working', async () => {
	const loginResponse = await login({ mode: 'cookie' });

	const loginBody = (await expectJsonResponse(loginResponse, 200)) as {
		data?: { access_token?: string; refresh_token?: string };
	};

	const loginCookie = toCookieHeader(getSetCookies(loginResponse.headers));

	expect(loginBody.data?.access_token).toEqual(expect.any(String));
	expect(loginBody.data?.refresh_token).toBeUndefined();
	expect(loginCookie).toContain('directus_refresh_token=');

	const refreshResponse = await postAuth('/auth/refresh', {}, loginCookie);

	const refreshBody = (await expectJsonResponse(refreshResponse, 200)) as {
		data?: { access_token?: string; refresh_token?: string };
	};

	const refreshCookie = toCookieHeader(getSetCookies(refreshResponse.headers));

	expect(refreshBody.data?.access_token).toEqual(expect.any(String));
	expect(refreshBody.data?.refresh_token).toBeUndefined();
	expect(refreshCookie).toContain('directus_refresh_token=');

	const logoutResponse = await postAuth('/auth/logout', {}, refreshCookie);
	expect(logoutResponse.status).toBe(204);

	const afterLogoutRefresh = await postAuth('/auth/refresh', {}, refreshCookie);
	await expectJsonResponse(afterLogoutRefresh, 401);
});

test('session refresh and logout keep regular Directus session cookies working', async () => {
	const loginResponse = await login({ mode: 'session' });

	const loginBody = (await expectJsonResponse(loginResponse, 200)) as {
		data?: { access_token?: string; refresh_token?: string };
	};

	const loginCookie = toCookieHeader(getSetCookies(loginResponse.headers));

	expect(loginBody.data?.access_token).toBeUndefined();
	expect(loginBody.data?.refresh_token).toBeUndefined();
	expect(loginCookie).toContain('directus_session_token=');

	const refreshResponse = await postAuth('/auth/refresh', { mode: 'session' }, loginCookie);

	const refreshBody = (await expectJsonResponse(refreshResponse, 200)) as {
		data?: { access_token?: string; refresh_token?: string };
	};

	const refreshCookie = toCookieHeader(getSetCookies(refreshResponse.headers));

	expect(refreshBody.data?.access_token).toBeUndefined();
	expect(refreshBody.data?.refresh_token).toBeUndefined();
	expect(refreshCookie).toContain('directus_session_token=');

	await expectJsonResponse(await fetch(`${baseUrl}/users/me`, { headers: { Cookie: refreshCookie } }), 200);

	const logoutResponse = await postAuth('/auth/logout', { mode: 'session' }, refreshCookie);
	expect(logoutResponse.status).toBe(204);

	const afterLogoutMe = await fetch(`${baseUrl}/users/me`, { headers: { Cookie: refreshCookie } });
	await expectJsonResponse(afterLogoutMe, 401);
});

const LOGIN_FAILURES = [
	{
		description: 'the password is wrong',
		body: { password: 'not-the-password' },
		status: 401,
		message: 'Invalid user credentials.',
		code: 'INVALID_CREDENTIALS',
	},
	{
		description: 'the email belongs to nobody',
		body: { email: 'nobody@example.com' },
		status: 401,
		message: 'Invalid user credentials.',
		code: 'INVALID_CREDENTIALS',
	},
	{
		description: 'the email is not an email',
		body: { email: 'invalidEmail' },
		status: 400,
		message: 'Invalid payload. "email" must be a valid email.',
		code: 'INVALID_PAYLOAD',
	},
	{
		description: 'no password is given',
		body: { password: undefined },
		status: 400,
		message: 'Invalid payload. "password" is required.',
		code: 'INVALID_PAYLOAD',
	},
];

for (const { description, body, status, message, code } of LOGIN_FAILURES) {
	test(`login is refused when ${description}`, async () => {
		const payload: Record<string, unknown> = { email: 'admin@example.com', password: 'pw', ...body };

		// `send` drops the key entirely rather than sending an explicit undefined
		for (const [key, value] of Object.entries(payload)) {
			if (value === undefined) delete payload[key];
		}

		const response = await postAuth('/auth/login', payload);

		expect(response.status).toBe(status);
		expect(response.headers.get('content-type')).toMatch(/application\/json/);

		expect(await response.json()).toMatchObject({
			errors: [{ message, extensions: { code } }],
		});
	});
}

/**
 * Regression tests for GHSA-43w7-r97m-44c8. A JSON number reached `WHERE token = ?` unchanged, and
 * MySQL/MariaDB compare a string column against a number by casting the string to its leading
 * digits, so the integer 44 matched the stored session token `44Hq...`.
 */

type AuthBody = { data?: { access_token?: string; refresh_token?: string } };

const NUMERIC_PREFIX = /^[1-9]\d*/;

/** A live session whose token a number would match, so the lookup is reached with something to find */
async function sessionTokenWithNumericPrefix(): Promise<string> {
	const loginBody = (await expectJsonResponse(await login({}), 200)) as AuthBody;
	let token = loginBody.data!.refresh_token!;

	// `nanoid(64)` draws from a 64 character alphabet holding nine non-zero digits, so roughly one
	// rotation in seven lands on one, and rotating is far cheaper than signing in again
	for (let attempt = 0; attempt < 80 && !NUMERIC_PREFIX.test(token); attempt++) {
		const body = (await expectJsonResponse(await postAuth('/auth/refresh', { refresh_token: token }), 200)) as AuthBody;
		token = body.data!.refresh_token!;
	}

	if (!NUMERIC_PREFIX.test(token)) {
		throw new Error('No session token started with 1-9 after 80 rotations');
	}

	return token;
}

/** The session is still usable, so nothing was rotated or deleted out from under it */
async function expectSessionIntact(token: string) {
	const body = (await expectJsonResponse(await postAuth('/auth/refresh', { refresh_token: token }), 200)) as AuthBody;

	expect(body.data?.access_token).toEqual(expect.any(String));
}

test('refresh refuses a number that a live session token would match numerically', async () => {
	const token = await sessionTokenWithNumericPrefix();

	const response = await postAuth('/auth/refresh', { refresh_token: Number(NUMERIC_PREFIX.exec(token)![0]) });

	expect(await expectJsonResponse(response, 400)).toMatchObject({
		errors: [{ extensions: { code: 'INVALID_PAYLOAD' } }],
	});

	await expectSessionIntact(token);
});

test('logout refuses a number that a live session token would match numerically', async () => {
	const token = await sessionTokenWithNumericPrefix();

	const response = await postAuth('/auth/logout', { refresh_token: Number(NUMERIC_PREFIX.exec(token)![0]) });

	expect(await expectJsonResponse(response, 400)).toMatchObject({
		errors: [{ extensions: { code: 'INVALID_PAYLOAD' } }],
	});

	await expectSessionIntact(token);
});

test('refresh refuses a refresh token cookie that decodes to a number', async () => {
	const token = await sessionTokenWithNumericPrefix();

	// cookie-parser decodes a `j:` prefixed cookie as JSON, so this one reaches the handler as a number
	const cookie = `directus_refresh_token=j:${NUMERIC_PREFIX.exec(token)![0]}`;

	expect(await expectJsonResponse(await postAuth('/auth/refresh', {}, cookie), 400)).toMatchObject({
		errors: [{ extensions: { code: 'INVALID_PAYLOAD' } }],
	});

	await expectSessionIntact(token);
});
