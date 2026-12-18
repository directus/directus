import { SchemaBuilder } from '@directus/schema-builder';

export const schema = new SchemaBuilder()
	.collection('articles', (c) => {
		c.field('id').id();
		c.field('title').string();
		c.field('author').m2o('users', 'articles');
		c.field('tags').m2m('tags');
		c.field('links').o2m('links', 'article_id', (r) => r.options({ meta: { sort_field: 'position' } }));
		c.field('blocks').m2a(['date_blocks', 'text_blocks']);
		c.field('votes').integer();
		c.field('release').dateTime();
	})
	.collection('date_blocks', (c) => {
		c.field('id').id();
		c.field('date').date();
	})
	.collection('text_blocks', (c) => {
		c.field('id').id();
		c.field('text').text();
	})
	.collection('tags', (c) => {
		c.field('id').id();
		c.field('tag').string();
	})
	.collection('users', (c) => {
		c.field('id').id();
		c.field('name').string();
		c.field('articles').alias(['o2m']);
	})
	.collection('links', (c) => {
		c.field('id').id();
		c.field('link').string();
		c.field('rank').integer();
		c.field('position').integer();
	});

export const snapshot = schema.snapshot();
