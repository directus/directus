import { describe, expect, test } from 'vitest';
import { createCollectionForbiddenError } from '../../../permissions/utils/create-error.js';
import { schema } from '../../../test-utils/build-ast.js';
import { assertScopeAllowed } from './assert-scope-allowed.js';

const relation = schema.relations.find(({ collection, field }) => collection === 'articles' && field === 'item')!;

describe('assertScopeAllowed', () => {
	test('should allow one of the allowed collections', () => {
		expect(() => assertScopeAllowed({ relation, collection: 'pages', nodePath: 'item:pages' })).not.toThrow();
	});

	test('should refuse any other collection as forbidden, at the given path', () => {
		expect(() => assertScopeAllowed({ relation, collection: 'users', nodePath: 'item:users' })).toThrow(
			createCollectionForbiddenError('item:users', 'users'),
		);
	});
});
