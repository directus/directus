#!/usr/bin/env node
/* eslint-disable no-console */

const USAGE = `Recreates the test data of the Directus Studio WCAG 2.2 audit (9 December 2026).
Needs Node 20 or later and an Admin account.

  DIRECTUS_TOKEN=<admin static token> node seed-a11y-audit.mjs
  DIRECTUS_EMAIL=<email> DIRECTUS_PASSWORD=<password> node seed-a11y-audit.mjs

Options:
  --remove        delete the audit data again
  --allow-remote  allow a DIRECTUS_URL that is not on this machine
  --help          show this text

DIRECTUS_URL defaults to http://localhost:8055.`;

const COLLECTION = 'a11y_audit_articles';
const USER_EMAIL = 'a11y-audit-user@example.com';
const INVITEE_EMAIL = 'a11y-audit-invitee@example.com';
const FILE_NAME = 'a11y-audit-asset.txt';
const FIRST_TITLE = 'Zebra crossings audit article (edited)';
const SECOND_TITLE = 'Aardvark habitats audit article';

const args = process.argv.slice(2);
const unknown = args.filter((arg) => !['--remove', '--allow-remote', '--help'].includes(arg));
const base = (process.env.DIRECTUS_URL ?? 'http://localhost:8055').replace(/\/+$/, '');

let token = process.env.DIRECTUS_TOKEN;

async function request(method, path, body) {
	const isForm = body instanceof FormData;

	const response = await fetch(`${base}${path}`, {
		method,
		headers: {
			...(token && { Authorization: `Bearer ${token}` }),
			...(body && !isForm && { 'Content-Type': 'application/json' }),
		},
		body: isForm ? body : body && JSON.stringify(body),
	});

	const json = await response.json().catch(() => null);

	if (!response.ok) {
		const reason = json?.errors?.map((error) => error.message).join('; ') ?? response.statusText;
		throw new Error(`${method} ${path.split('?')[0]} failed (${response.status}): ${reason}`);
	}

	return json?.data;
}

async function findOne(path, field, value) {
	const filter = encodeURIComponent(JSON.stringify({ [field]: { _eq: value } }));
	const rows = await request('GET', `${path}?limit=1&filter=${filter}`);
	return rows[0];
}

async function ensure(label, find, create) {
	const existing = await find();

	if (existing) {
		console.log(`exists   ${label}`);
		return existing;
	}

	const created = await create();
	console.log(`created  ${label}`);
	return created;
}

async function collectionExists() {
	const collections = await request('GET', '/collections');
	return collections.find(({ collection }) => collection === COLLECTION);
}

const userField = (field, special) => ({
	field,
	type: 'uuid',
	meta: {
		special: [special],
		interface: 'select-dropdown-m2o',
		options: { template: '{{avatar}} {{first_name}} {{last_name}}' },
		display: 'user',
		readonly: true,
		hidden: true,
		width: 'half',
	},
	schema: {},
});

const dateField = (field, special) => ({
	field,
	type: 'timestamp',
	meta: {
		special: [special],
		interface: 'datetime',
		readonly: true,
		hidden: true,
		width: 'half',
		display: 'datetime',
		display_options: { relative: true },
	},
	schema: {},
});

const collectionPayload = {
	collection: COLLECTION,
	schema: {},
	meta: {
		note: 'Accessibility audit fixture collection 2026-12-09',
		sort_field: 'sort',
		archive_field: 'archived',
		archive_value: 'true',
		unarchive_value: 'false',
		singleton: false,
	},
	fields: [
		{
			field: 'id',
			type: 'integer',
			meta: { hidden: true, interface: 'input', readonly: true },
			schema: { is_primary_key: true, has_auto_increment: true },
		},
		{
			field: 'archived',
			type: 'boolean',
			meta: {
				special: ['cast-boolean'],
				interface: 'boolean',
				display: 'boolean',
				display_options: {
					iconOn: 'archive',
					colorOn: 'var(--theme--foreground-subdued)',
					labelOn: '$t:archived',
					iconOff: 'unarchive',
					colorOff: 'transparent',
					labelOff: '$t:not_archived',
				},
			},
			schema: { default_value: false, is_nullable: false },
		},
		{ field: 'sort', type: 'integer', meta: { interface: 'input', hidden: true }, schema: {} },
		userField('user_created', 'user-created'),
		dateField('date_created', 'date-created'),
		userField('user_updated', 'user-updated'),
		dateField('date_updated', 'date-updated'),
	],
};

// Title comes first, as it did before the audit dragged Attachment above it (task T6).
const customFields = [
	{
		field: 'title',
		type: 'string',
		meta: { interface: 'input', required: true, options: { placeholder: 'Type the article title' }, sort: 8 },
		schema: {},
	},
	{ field: 'author', type: 'uuid', meta: { interface: 'select-dropdown-m2o', special: ['m2o'], sort: 9 }, schema: {} },
	{ field: 'attachment', type: 'uuid', meta: { interface: 'file', special: ['file'], sort: 10 }, schema: {} },
];

const relations = [
	{ field: 'user_created', related_collection: 'directus_users', schema: {} },
	{ field: 'user_updated', related_collection: 'directus_users', schema: {} },
	{ field: 'author', related_collection: 'directus_users', schema: { on_delete: 'SET NULL' } },
	{ field: 'attachment', related_collection: 'directus_files', schema: { on_delete: 'SET NULL' } },
];

async function seed() {
	await ensure(`collection ${COLLECTION}`, collectionExists, () => request('POST', '/collections', collectionPayload));

	const fields = await request('GET', `/fields/${COLLECTION}`);

	for (const payload of customFields) {
		await ensure(
			`field ${payload.field}`,
			() => fields.find(({ field }) => field === payload.field),
			() => request('POST', `/fields/${COLLECTION}`, payload),
		);
	}

	const existingRelations = await request('GET', `/relations/${COLLECTION}`);

	for (const relation of relations) {
		await ensure(
			`relation ${relation.field} -> ${relation.related_collection}`,
			() => existingRelations.find(({ field }) => field === relation.field),
			() => request('POST', '/relations', { collection: COLLECTION, ...relation }),
		);
	}

	const user = await ensure(
		`user ${USER_EMAIL}`,
		() => findOne('/users', 'email', USER_EMAIL),
		() =>
			request('POST', '/users', {
				first_name: 'Audit',
				last_name: 'Tester',
				email: USER_EMAIL,
				title: 'Accessibility auditor',
			}),
	);

	// Created directly with status "invited", so no email is sent.
	await ensure(
		`invited user ${INVITEE_EMAIL}`,
		() => findOne('/users', 'email', INVITEE_EMAIL),
		() => request('POST', '/users', { email: INVITEE_EMAIL, status: 'invited' }),
	);

	const file = await ensure(
		`file ${FILE_NAME}`,
		() => findOne('/files', 'filename_download', FILE_NAME),
		() => {
			const form = new FormData();
			form.append('title', 'A11y Audit Asset');
			form.append('description', 'Small text file used by the accessibility audit.');
			const content = 'Directus accessibility audit fixture file, 2026-12-09.\n';
			form.append('file', new Blob([content], { type: 'text/plain' }), FILE_NAME);
			return request('POST', '/files', form);
		},
	);

	const items = `/items/${COLLECTION}`;

	const first = await ensure(
		`item "${FIRST_TITLE}"`,
		() => findOne(items, 'title', FIRST_TITLE),
		() => request('POST', items, { title: FIRST_TITLE, author: user.id, attachment: file.id }),
	);

	await ensure(
		`item "${SECOND_TITLE}"`,
		() => findOne(items, 'title', SECOND_TITLE),
		() => request('POST', items, { title: SECOND_TITLE }),
	);

	console.log(`
Ready. Open these paths in the Studio (the dev app runs at http://localhost:8080):
  /admin/content/${COLLECTION}
  /admin/content/${COLLECTION}/${first.id}
  /admin/settings/data-model/${COLLECTION}
  /admin/users/${user.id}
  /admin/files/${file.id}`);
}

async function remove() {
	const drop = async (label, found, path) => {
		if (found) await request('DELETE', path(found));
		console.log(`${found ? 'removed ' : 'missing '} ${label}`);
	};

	await drop(`collection ${COLLECTION} and its items`, await collectionExists(), () => `/collections/${COLLECTION}`);
	await drop(`file ${FILE_NAME}`, await findOne('/files', 'filename_download', FILE_NAME), ({ id }) => `/files/${id}`);

	for (const email of [USER_EMAIL, INVITEE_EMAIL]) {
		await drop(`user ${email}`, await findOne('/users', 'email', email), ({ id }) => `/users/${id}`);
	}
}

async function main() {
	if (args.includes('--help')) return console.log(USAGE);
	if (unknown.length) throw new Error(`Unknown option: ${unknown.join(', ')}`);

	const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname);

	if (!isLocal && !args.includes('--allow-remote')) {
		throw new Error(`${base} is not a local instance. Add --allow-remote if you really want to change it.`);
	}

	if (!token) {
		const { DIRECTUS_EMAIL: email, DIRECTUS_PASSWORD: password } = process.env;
		if (!email || !password) throw new Error(`Credentials are missing.\n\n${USAGE}`);
		token = (await request('POST', '/auth/login', { email, password })).access_token;
	}

	await (args.includes('--remove') ? remove() : seed());
}

main().catch((error) => {
	console.error(error.cause ? `${error.message}: ${error.cause.message || error.cause.code}` : error.message);
	process.exitCode = 1;
});
