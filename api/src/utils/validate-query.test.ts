import { useEnv } from '@directus/env';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mockEnv } from '../test-utils/env.js';

vi.mock('@directus/env');

beforeEach(() => {
	vi.resetModules();

	vi.mocked(useEnv).mockReturnValue(mockEnv({}));
});

afterEach(() => {
	vi.clearAllMocks();
});

describe('max limit', () => {
	describe('max limit of 100', async () => {
		vi.mocked(useEnv).mockReturnValue(mockEnv({ QUERY_LIMIT_MAX: 100 }));
		const { validateQuery } = await import('./validate-query.js');

		test.each([-1, 1, 25])('should accept number %i', (limit) => {
			expect(() => validateQuery({ limit })).not.toThrowError('limit');
		});

		test('should error with 101', () => {
			expect(() => validateQuery({ limit: 101 })).toThrowError('limit');
		});
	});

	test('should accept 101 when no limit defined', async () => {
		const { validateQuery } = await import('./validate-query.js');

		expect(() => validateQuery({ limit: 101 })).not.toThrowError('limit');
	});

	test('should accept 101 when unlimited', async () => {
		vi.mocked(useEnv).mockReturnValue(mockEnv({ QUERY_LIMIT_MAX: -1 }));
		const { validateQuery } = await import('./validate-query.js');

		expect(() => validateQuery({ limit: 101 })).not.toThrowError('limit');
	});
});

describe('export', async () => {
	const { validateQuery } = await import('./validate-query.js');

	test.each(['csv', 'csv_utf8', 'json', 'xml', 'yaml'])('should accept format %i', (format) => {
		expect(() => validateQuery({ export: format } as any)).not.toThrowError();
	});

	test('should error with invalid formats', () => {
		expect(() => validateQuery({ export: 'invalid-format' } as any)).toThrowError('"export" must be one of');
		expect(() => validateQuery({ export: 'csv_invalid' } as any)).toThrowError('"export" must be one of');
	});
});

describe('alias validation', async () => {
	const { validateQuery } = await import('./validate-query.js');

	test('accepts plain field alias', () => {
		expect(() => validateQuery({ alias: { myAlias: 'some_field' } })).not.toThrow();
	});

	test('accepts valid json() function in alias value', () => {
		expect(() => validateQuery({ alias: { myAlias: 'json(metadata, color)' } })).not.toThrow();
	});

	test('accepts json() with dot path in alias value', () => {
		expect(() => validateQuery({ alias: { myAlias: 'json(metadata, settings.theme)' } })).not.toThrow();
	});

	test('accepts json() with relational path in alias value', () => {
		expect(() => validateQuery({ alias: { myAlias: 'json(category_id.metadata, color)' } })).not.toThrow();
	});

	test('rejects alias value with dot (non-json)', () => {
		expect(() => validateQuery({ alias: { myAlias: 'relation.field' } })).toThrow(
			`"alias" value can't contain a period`,
		);
	});

	test('rejects alias key with dot', () => {
		expect(() => validateQuery({ alias: { 'my.alias': 'field' } })).toThrow(`"alias" key can't contain a period`);
	});

	test('rejects malformed json() syntax in alias value — missing comma', () => {
		expect(() => validateQuery({ alias: { myAlias: 'json(metadata)' } })).toThrow('Invalid json() syntax');
	});

	test('rejects malformed json() syntax in alias value — missing field', () => {
		expect(() => validateQuery({ alias: { myAlias: 'json(, color)' } })).toThrow('Invalid json() syntax');
	});

	test('rejects malformed json() syntax in alias value — missing path', () => {
		expect(() => validateQuery({ alias: { myAlias: 'json(metadata,)' } })).toThrow('Invalid json() syntax');
	});
});

describe('alias relational depth', async () => {
	vi.resetModules();
	const { validateQuery } = await import('./validate-query.js');

	beforeEach(() => {
		vi.mocked(useEnv).mockReturnValue(mockEnv({ MAX_RELATIONAL_DEPTH: 2 }));
	});

	test('checks depth against resolved alias value, not key', () => {
		// alias key "myAlias" has depth 1, but the value resolves to depth 2 (category_id + metadata)
		expect(() =>
			validateQuery({
				fields: ['myAlias'],
				alias: { myAlias: 'json(category_id.metadata, color)' },
			}),
		).not.toThrow();
	});

	test('rejects alias that resolves beyond max relational depth', () => {
		// depth 3: a.b.c
		expect(() =>
			validateQuery({
				fields: ['myAlias'],
				alias: { myAlias: 'json(a.b.field, path)' },
			}),
		).toThrow('Max relational depth exceeded');
	});
});

describe('sort validation', async () => {
	const { validateQuery } = await import('./validate-query.js');

	test('accepts plain field in sort', () => {
		expect(() => validateQuery({ sort: ['title'] })).not.toThrow();
	});

	test('accepts plain field with leading dash in sort', () => {
		expect(() => validateQuery({ sort: ['-title'] })).not.toThrow();
	});

	test('accepts valid json() in sort', () => {
		expect(() => validateQuery({ sort: ['json(metadata, color)'] })).not.toThrow();
	});

	test('accepts valid json() with leading dash in sort', () => {
		expect(() => validateQuery({ sort: ['-json(metadata, color)'] })).not.toThrow();
	});

	test('accepts json() with dotted path in sort', () => {
		expect(() => validateQuery({ sort: ['json(metadata, settings.theme)'] })).not.toThrow();
	});

	test('accepts multiple sort fields including json()', () => {
		expect(() => validateQuery({ sort: ['title', 'json(metadata, color)', '-date_created'] })).not.toThrow();
	});

	test('accepts multiple json() sort fields', () => {
		expect(() => validateQuery({ sort: ['json(metadata, color)', '-json(metadata, priority)'] })).not.toThrow();
	});

	test('rejects malformed json() among otherwise valid sort fields', () => {
		expect(() => validateQuery({ sort: ['title', 'json(metadata)', '-date_created'] })).toThrow(
			'Invalid json() syntax',
		);
	});

	test('rejects malformed json() in sort — missing comma', () => {
		expect(() => validateQuery({ sort: ['json(metadata)'] })).toThrow('Invalid json() syntax');
	});

	test('rejects malformed json() in sort — missing field', () => {
		expect(() => validateQuery({ sort: ['json(, color)'] })).toThrow('Invalid json() syntax');
	});

	test('rejects malformed json() in sort — missing path', () => {
		expect(() => validateQuery({ sort: ['json(metadata,)'] })).toThrow('Invalid json() syntax');
	});

	test('rejects malformed json() with leading dash in sort', () => {
		expect(() => validateQuery({ sort: ['-json(metadata)'] })).toThrow('Invalid json() syntax');
	});
});

describe('sort relational depth', async () => {
	vi.resetModules();
	const { validateQuery } = await import('./validate-query.js');

	beforeEach(() => {
		vi.mocked(useEnv).mockReturnValue(mockEnv({ MAX_RELATIONAL_DEPTH: 2 }));
	});

	test('dotted json path in sort does not inflate relational depth', () => {
		// json(metadata, path.with.dots) has relational depth 1 — dots inside json path are not relational segments
		expect(() =>
			validateQuery({
				sort: ['json(metadata, path.with.dots)'],
			}),
		).not.toThrow();
	});

	test('sort field exceeding max relational depth throws', () => {
		// a.b.c has relational depth 3 > 2
		expect(() =>
			validateQuery({
				sort: ['a.b.c'],
			}),
		).toThrow('Max relational depth exceeded');
	});

	test('sort resolves through alias before checking depth', () => {
		// alias key has depth 1, resolved value has depth 3 → should throw
		expect(() =>
			validateQuery({
				sort: ['mySort'],
				alias: { mySort: 'json(a.b.field, path)' },
			}),
		).toThrow('Max relational depth exceeded');
	});

	test('sort with leading dash strips prefix before alias lookup', () => {
		// -mySort resolves via alias to depth 1 → should not throw
		expect(() =>
			validateQuery({
				sort: ['-mySort'],
				alias: { mySort: 'json(metadata, color)' },
			}),
		).not.toThrow();
	});
});

describe('group validation', async () => {
	const { validateQuery } = await import('./validate-query.js');

	test.each(['status', 'year(published_on)', 'json(data, a)', 'json(data, a.b)'])('accepts own field %s', (field) => {
		expect(() => validateQuery({ group: [field] })).not.toThrow();
	});

	test.each([
		'author.name',
		'author.year(published_on)',
		'year(author.published_on)',
		'json(author.data, a)',
		'$FOLLOW(comments, article)',
	])('rejects relational field %s', (field) => {
		expect(() => validateQuery({ group: [field] })).toThrow(`Can't group by relational field "${field}"`);
	});

	test('rejects a relational field in a nested group', () => {
		expect(() => validateQuery({ deep: { comments: { _group: ['article.title'] } } })).toThrow(
			`Can't group by relational field "article.title"`,
		);
	});

	test('accepts own fields in a nested group', () => {
		expect(() => validateQuery({ deep: { comments: { replies: { _group: ['json(data, a.b)'] } } } })).not.toThrow();
	});
});

describe('aggregate validation', async () => {
	const { validateQuery } = await import('./validate-query.js');

	test.each(['*', 'rating', 'year(published_on)', 'count(tags)'])('accepts own field %s', (field) => {
		expect(() => validateQuery({ aggregate: { max: [field] } })).not.toThrow();
	});

	test.each(['json(data, a)', 'json(data, a.b)', 'json(author.data, a)'])('rejects json function %s', (field) => {
		expect(() => validateQuery({ aggregate: { max: [field] } })).toThrow(`Can't aggregate json function "${field}"`);

		expect(() => validateQuery({ deep: { comments: { _aggregate: { max: [field] } } } })).toThrow(
			`Can't aggregate json function "${field}"`,
		);
	});

	test.each(['author.name', 'year(author.published_on)', '$FOLLOW(comments, article)'])(
		'rejects relational field %s',
		(field) => {
			expect(() => validateQuery({ aggregate: { count: ['*'], max: [field] } })).toThrow(
				`Can't aggregate relational field "${field}"`,
			);
		},
	);

	test('rejects a relational field in a nested aggregate', () => {
		expect(() => validateQuery({ deep: { comments: { _aggregate: { sum: ['article.rating'] } } } })).toThrow(
			`Can't aggregate relational field "article.rating"`,
		);
	});

	test('accepts own fields in a nested aggregate', () => {
		expect(() => validateQuery({ deep: { comments: { replies: { _aggregate: { count: ['id'] } } } } })).not.toThrow();
	});
});
