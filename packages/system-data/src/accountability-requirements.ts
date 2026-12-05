/**
 * Actions the API restricts to an `admin` or an authenticated `user`, regardless of RBAC.
 * Gated in the services, except `directus_extensions`, which is gated in its route handlers.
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
