import { SchemaBuilder } from '@directus/schema-builder';
import type { Permission } from '@directus/types';
import type { Rules } from '../permissions/modules/fetch-rules/fetch-rules.js';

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
	.build();

// The schema builder has no geometry type
schema.collections['places']!.fields['location']!.type = 'geometry.Point';

/** Builds read rules from permission rows, filling in defaults and grouping by collection in order */
export function rulesFrom(rows: Partial<Permission>[]): Rules<'read'> {
	const read = new Map<string, Permission[]>();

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

		const collectionRules = read.get(permission.collection);

		if (collectionRules) {
			collectionRules.push(permission);
		} else {
			read.set(permission.collection, [permission]);
		}
	});

	return { read };
}
