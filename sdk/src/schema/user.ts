import type { MaskedField, MergeCoreCollection, StringLiteralUnion } from '../index.js';
import type { DirectusAccess } from './access.js';
import type { DirectusFile } from './file.js';
import type { DirectusRole } from './role.js';

/**
 * directus_users type
 */
export type DirectusUser<Schema = any> = MergeCoreCollection<
	Schema,
	'directus_users',
	{
		id: string; // uuid
		status: StringLiteralUnion<
			'draft' | 'invited' | 'unverified' | 'active' | 'suspended' | 'archived' | 'inactive-license'
		>;
		first_name: string | null;
		last_name: string | null;
		email: string | null;
		password: MaskedField;
		token: MaskedField;
		last_access: 'datetime' | null;
		last_page: string | null;
		external_identifier: string | null;
		tfa_secret: MaskedField;
		auth_data: MaskedField<Record<string, any> | null>;
		provider: string;
		appearance: StringLiteralUnion<'auto' | 'dark' | 'light'> | null;
		theme_light: string | null;
		theme_dark: string | null;
		theme_light_overrides: Record<string, unknown> | null;
		theme_dark_overrides: Record<string, unknown> | null;
		role: DirectusRole<Schema> | string | null;
		policies: string[] | DirectusAccess<Schema>[];
		language: string | null;
		text_direction: StringLiteralUnion<'ltr' | 'rtl' | 'auto'>;
		avatar: DirectusFile<Schema> | string | null;
		title: string | null;
		description: string | null;
		location: string | null;
		tags: string[] | null;
		email_notifications: boolean | null;
	}
>;
