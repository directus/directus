import { randomUUID } from 'node:crypto';
import {
	createCollection,
	createDirectus,
	createItem,
	createUser,
	deleteCollection,
	rest,
	staticToken,
} from '@directus/sdk';
import { port } from '@utils/constants.js';
import { getUID } from '@utils/getUID.js';
import { expect, test } from 'vitest';

const api = createDirectus(`http://localhost:${port}`).with(rest()).with(staticToken('admin'));

async function setupUser() {
	// Ensure the user exists
	const email = `${randomUUID()}@test.com`;

	await api.request(
		createUser({
			first_name: 'Test',
			last_name: 'User',
			email,
			password: 'secret',
		}),
	);

	return { email };
}

async function setupWS() {
	const socket = new WebSocket(`ws://localhost:${port}/websocket`);

	await new Promise((resolve) => {
		socket.addEventListener('open', () => {
			resolve(true);
		});
	});

	return {
		socket,
		send: (data: any) => socket.send(JSON.stringify(data)),
		receive: (type?: string) => {
			return new Promise((resolve) => {
				socket.addEventListener('message', (event) => {
					const message = JSON.parse(event.data);

					if (!type || message.type === type) {
						resolve(message);
					}
				});
			});
		},
	};
}

test('auth with email & password', async () => {
	const { email } = await setupUser();
	const socket = await setupWS();

	socket.send({
		type: 'auth',
		email,
		password: 'secret',
	});

	const result = await socket.receive('auth');

	expect(result).toEqual({
		type: 'auth',
		status: 'ok',
		refresh_token: expect.any(String),
	});
});

test('auth with non existent email', async () => {
	const socket = await setupWS();

	socket.send({
		type: 'auth',
		email: 'non_existent@test.com',
		password: 'secret',
	});

	const result = await socket.receive('auth');

	expect(result).toEqual({
		type: 'auth',
		status: 'error',
		error: {
			code: 'AUTH_FAILED',
			message: 'Authentication handshake failed.',
		},
	});
});

test('auth with invalid email', async () => {
	const socket = await setupWS();

	socket.send({
		type: 'auth',
		email: 'invalid',
		password: 'secret',
	});

	const result = await socket.receive('auth');

	expect(result).toEqual({
		type: 'auth',
		status: 'error',
		error: {
			code: 'AUTH_FAILED',
			message: 'Authentication handshake failed.',
		},
	});
});

test('auth with invalid password', async () => {
	const { email } = await setupUser();
	const socket = await setupWS();

	socket.send({
		type: 'auth',
		email: email,
		password: 'invalid',
	});

	const result = await socket.receive('auth');

	expect(result).toEqual({
		type: 'auth',
		status: 'error',
		error: {
			code: 'AUTH_FAILED',
			message: 'Authentication handshake failed.',
		},
	});
});

test('auth with missing password', async () => {
	const { email } = await setupUser();
	const socket = await setupWS();

	socket.send({
		type: 'auth',
		email: email,
	});

	const result = await socket.receive('auth');

	expect(result).toEqual({
		type: 'auth',
		status: 'error',
		error: {
			code: 'AUTH_FAILED',
			message: 'Authentication handshake failed.',
		},
	});
});

test('auth with token', async () => {
	const socket = await setupWS();

	socket.send({
		type: 'auth',
		access_token: 'admin',
	});

	const result = await socket.receive('auth');

	expect(result).toEqual({
		type: 'auth',
		status: 'ok',
	});
});

test('auth with invalid token', async () => {
	const socket = await setupWS();

	socket.send({
		type: 'auth',
		access_token: 'invalid',
	});

	const result = await socket.receive('auth');

	expect(result).toEqual({
		type: 'auth',
		status: 'error',
		error: {
			code: 'AUTH_FAILED',
			message: 'Authentication handshake failed.',
		},
	});
});

test('auth refresh', async () => {
	const { email } = await setupUser();
	const socket = await setupWS();

	socket.send({
		type: 'auth',
		email,
		password: 'secret',
	});

	const result = await socket.receive('auth');

	socket.send({
		type: 'auth',
		refresh_token: (result as any).refresh_token,
	});

	const refreshResult = await socket.receive('auth');

	expect(refreshResult).toEqual({
		type: 'auth',
		status: 'ok',
		refresh_token: expect.any(String),
	});
});

/**
 * Regression test for GHSA-43w7-r97m-44c8. The auth message's `access_token` was adopted from the
 * client without a type check, so on MySQL/MariaDB the number 7 matched the static token `7x...`.
 */
test('auth ignores a numeric access_token sent alongside a refresh token', async () => {
	const collection = `${getUID()}_numeric_token`;
	const victimToken = `7x${randomUUID()}`;

	await api.request(
		createCollection({
			collection,
			fields: [
				{
					field: 'id',
					type: 'integer',
					schema: { is_primary_key: true, has_auto_increment: true },
					meta: { hidden: true },
				},
				{ field: 'secret', type: 'string', schema: {}, meta: {} },
			],
			schema: {},
			meta: { singleton: false },
		}),
	);

	try {
		await api.request(createItem(collection, { secret: 'victim only' }));

		// The only user allowed to read that collection, and their static token starts with a digit
		await api.request(
			createUser({
				first_name: 'Numeric',
				last_name: 'Prefix',
				email: `${randomUUID()}@test.com`,
				token: victimToken,
				policies: [
					{
						policy: {
							name: `Numeric prefix token ${randomUUID()}`,
							admin_access: false,
							app_access: false,
							permissions: [
								{ action: 'read', collection, fields: ['*'], permissions: {}, validation: {}, presets: {} },
							],
						},
					},
				],
			} as any),
		);

		const { email } = await setupUser();
		const socket = await setupWS();

		socket.send({ type: 'auth', email, password: 'secret' });
		const signIn = (await socket.receive('auth')) as { refresh_token: string };

		socket.send({
			type: 'auth',
			refresh_token: signIn.refresh_token,
			access_token: Number(victimToken.match(/^\d+/)![0]),
		});

		expect(await socket.receive('auth')).toEqual({
			type: 'auth',
			status: 'ok',
			refresh_token: expect.any(String),
		});

		// The connection belongs to the user that signed in, who may not read that collection, and not
		// to the holder of the `7x...` token, who may
		socket.send({ type: 'items', collection, action: 'read', uid: 'identity' });

		expect(await socket.receive('items')).toMatchObject({
			status: 'error',
			error: { code: 'FORBIDDEN' },
		});
	} finally {
		await api.request(deleteCollection(collection)).catch(() => {});
	}
});
