import { SchemaBuilder } from '@directus/schema-builder';
import type { Permission } from '@directus/types';
import type { Rules } from '../permissions/modules/fetch-rules/fetch-rules.js';
import { hasItemPermissions } from '../permissions/utils/has-item-permissions.js';

/** Schema shared by the read path tests: build, plan, render and execute */
export const schema = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('status').string();
		c.field('rating').integer();
		c.field('published_on').date();
		c.field('body').text();
		c.field('data').json();
		c.field('uid').uuid();
		c.field('author').m2o('users');
		c.field('comments').o2m('comments', 'article');
		c.field('tags').m2m('tags');
		c.field('item').a2o(['pages', 'headings', 'archive']);
	})
	.collection('users', (c) => {
		c.field('id').id();
		c.field('name').string();

		c.field('password')
			.string()
			.options({ special: ['conceal'] });
	})
	.collection('comments', (c) => {
		c.field('id').id();
		c.field('text').string();
		c.field('data').json();
	})
	.collection('tags', (c) => {
		c.field('id').id();
		c.field('name').string();
	})
	.collection('pages', (c) => {
		c.field('id').id();
		c.field('title').string();
	})
	.collection('headings', (c) => {
		c.field('id').id();
		c.field('title').string();
	})
	.collection('archive', (c) => {
		c.field('id').id();
		c.field('title').string();
	})
	.options({ status: 'archived' })
	.collection('sorted', (c) => {
		c.field('id').id();
		c.field('name').string();
		c.field('sort').integer().sort();
	})
	.collection('underscored', (c) => {
		c.field('_id').id();
		c.field('name').string();
	})
	.collection('places', (c) => {
		c.field('id').id();
		c.field('name').string();
		c.field('location').string();
	})
	.collection('categories', (c) => {
		c.field('id').id();
		c.field('name').string();
		c.field('children').o2m('categories', 'parent');
	})
	.collection('kinds', (c) => {
		c.field('id').id();
		c.field('orphan').alias(['o2m']);
		c.field('hash').hash();

		c.field('concealed')
			.string()
			.options({ special: ['conceal'] });

		c.field('encrypted')
			.string()
			.options({ special: ['encrypt'] });

		c.field('json').json();
		c.field('geometry').string();
		c.field('unknown').string();
		c.field('name').string();
	})
	.build();

// The schema builder has no geometry or unknown type
schema.collections['places']!.fields['location']!.type = 'geometry.Point';
schema.collections['kinds']!.fields['geometry']!.type = 'geometry.Point';
schema.collections['kinds']!.fields['unknown']!.type = 'unknown';

/** Builds read rules from permission rows the way `fetchRules` does, filling in defaults */
export function rulesFrom(rows: Partial<Permission>[]): Rules<'read'> {
	const read = new Map<
		string,
		{ permissions: Permission[]; allowedFields: Set<string> | null; unconditionalFields: Set<string> | null }
	>();

	rows.forEach((row, index) => {
		const permission: Permission = {
			id: index + 1,
			policy: 'p1',
			collection: '',
			action: 'read',
			permissions: {},
			validation: null,
			presets: null,
			fields: ['*'],
			...row,
		};

		let collectionRules = read.get(permission.collection);

		if (!collectionRules) {
			collectionRules = { permissions: [], allowedFields: new Set(), unconditionalFields: new Set() };
			read.set(permission.collection, collectionRules);
		}

		const fields = permission.fields ?? [];
		const isUnconditional = !hasItemPermissions(permission);

		collectionRules.permissions.push(permission);

		// `null` stands for every field, from the first `*` on
		if (fields.includes('*')) {
			collectionRules.allowedFields = null;

			if (isUnconditional) {
				collectionRules.unconditionalFields = null;
			}

			return;
		}

		for (const field of fields) {
			collectionRules.allowedFields?.add(field);

			if (isUnconditional) {
				collectionRules.unconditionalFields?.add(field);
			}
		}
	});

	return { read };
}
