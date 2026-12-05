/**
 * What the service layer demands of the request for a collection + action, regardless of RBAC.
 *
 * - `admin`: requires `accountability.admin` (internal calls with no `accountability` pass).
 * - `user`: requires an authenticated request (`accountability.user`).
 *
 * Gated in the service layer, except `directus_extensions`, which is gated in its route handlers.
 * Consumers decide what to do with an entry. Operations without a collection + action key
 * are not listed.
 */
export const ACCOUNTABILITY_REQUIREMENTS = [
	{ collection: 'directus_collections', action: 'create', requires: 'admin' },
	{ collection: 'directus_collections', action: 'delete', requires: 'admin' },
	{ collection: 'directus_collections', action: 'update', requires: 'admin' },
	{ collection: 'directus_comments', action: 'create', requires: 'user' },
	{ collection: 'directus_comments', action: 'delete', requires: 'user' },
	{ collection: 'directus_comments', action: 'update', requires: 'user' },
	{ collection: 'directus_extensions', action: 'create', requires: 'admin' },
	{ collection: 'directus_extensions', action: 'delete', requires: 'admin' },
	{ collection: 'directus_extensions', action: 'update', requires: 'admin' },
	{ collection: 'directus_fields', action: 'create', requires: 'admin' },
	{ collection: 'directus_fields', action: 'delete', requires: 'admin' },
	{ collection: 'directus_fields', action: 'update', requires: 'admin' },
	{ collection: 'directus_relations', action: 'create', requires: 'admin' },
	{ collection: 'directus_relations', action: 'delete', requires: 'admin' },
	{ collection: 'directus_relations', action: 'update', requires: 'admin' },
] as const;
