import { assertType, describe, expectTypeOf, test } from 'vitest';
import type {
	ApplyQueryFields,
	DirectusDeployment,
	DirectusUser,
	MaskedField,
	NestedPartial,
	Query,
	QueryFields,
	ReadDeploymentOutput,
	ReadItemOutput,
	ReadUserOutput,
	ReadWriteField,
} from '../src/index.js';
import { createItem } from '../src/index.js';
import type { TestSchema } from './schema.js';

describe('ReadWriteField', () => {
	test('the read type is used for query output', () => {
		type Case = ApplyQueryFields<TestSchema, { value: ReadWriteField<'read', 'write'> }, ['value']>;

		expectTypeOf<Case>().toEqualTypeOf<{ value: 'read' }>();
	});

	test('the write type is used for nested input', () => {
		type Case = NestedPartial<{ value: ReadWriteField<'read', { write: string }> }>;

		assertType<Case>({ value: { write: 'foo' } });

		// @ts-expect-error the read type cannot be written
		assertType<Case>({ value: 'read' });
	});

	test('the read type is used for filter operators', () => {
		type Item = { id: number; value: ReadWriteField<string | null, { write: string }> };

		assertType<Query<TestSchema, Item>>({ filter: { value: { _eq: 'foo' } } });

		// @ts-expect-error the write type is not filterable
		assertType<Query<TestSchema, Item>>({ filter: { value: { _eq: { write: 'foo' } } } });
	});

	test('masked fields only filter on null', () => {
		type Item = { id: number; value: MaskedField };

		assertType<Query<TestSchema, Item>>({ filter: { value: { _nnull: true } } });

		// @ts-expect-error the API rejects value comparisons on masked fields
		assertType<Query<TestSchema, Item>>({ filter: { value: { _eq: '**********' } } });
	});

	test('a ReadWriteField is classified as flat, not relational', () => {
		interface Schema {
			items: { id: string; value: MaskedField }[];
		}

		type ItemFields = QueryFields<Schema, Schema['items'][number]>;

		assertType<ItemFields>(['value']);
		assertType<ItemFields>(['*']);

		// @ts-expect-error value is not relational, an object field-spec must be rejected
		assertType<ItemFields>([{ value: ['*'] }]);
	});
});

describe('MaskedField', () => {
	test('reads as the mask and keeps null', () => {
		type Case = ApplyQueryFields<TestSchema, { value: MaskedField }, ['value']>;

		expectTypeOf<Case['value']>().toEqualTypeOf<'**********' | null>();
	});

	test('writes as a nullable string by default', () => {
		type Case = NestedPartial<{ value: MaskedField }>;

		expectTypeOf<Case['value']>().toEqualTypeOf<string | null | undefined>();
	});

	test('writes as the given type', () => {
		type Case = NestedPartial<{ value: MaskedField<{ token: string }> }>;

		assertType<Case>({ value: { token: 'foo' } });

		// @ts-expect-error object fields cannot round-trip the mask
		assertType<Case>({ value: '**********' });
	});

	test('MaskedField<never> reads as the mask and rejects every write', () => {
		type Output = ApplyQueryFields<TestSchema, { value: MaskedField<never> }, ['value']>;
		type Input = NestedPartial<{ value: MaskedField<never> }>;

		expectTypeOf<Output['value']>().toEqualTypeOf<'**********' | null>();

		assertType<Input>({});

		// @ts-expect-error the API rejects writes to this field
		assertType<Input>({ value: 'foo' });

		// @ts-expect-error null is a write too
		assertType<Input>({ value: null });
	});

	test('the wildcard leaves sibling fields untouched', () => {
		type Case = ApplyQueryFields<TestSchema, { id: number; label: string; value: MaskedField }, ['*']>;

		expectTypeOf<Case>().toEqualTypeOf<{ id: number; label: string; value: '**********' | null }>();
	});
});

describe('masked fields on core collections', () => {
	test('directus_users.password reads as the mask and writes as a string', () => {
		type Output = ReadUserOutput<TestSchema, { fields: ['password'] }>;
		type Input = NestedPartial<DirectusUser<TestSchema>>;

		expectTypeOf<Output>().toEqualTypeOf<{ password: '**********' | null }>();

		assertType<Input>({ password: 'foo' });
	});

	test('directus_deployments.credentials keeps its object write shape', () => {
		type Output = ReadDeploymentOutput<TestSchema, { fields: ['credentials'] }>;
		type Input = NestedPartial<DirectusDeployment<TestSchema>>;

		expectTypeOf<Output>().toEqualTypeOf<{ credentials: '**********' | null }>();

		assertType<Input>({ credentials: { access_token: 'foo' } });

		// @ts-expect-error object fields cannot round-trip the mask
		assertType<Input>({ credentials: '**********' });
	});
});

describe('masked fields on the generic item commands', () => {
	type Schema = { secrets: { id: number; value: MaskedField<{ token: string }> }[] };

	test('read as the mask and write as the real shape', () => {
		expectTypeOf<ReadItemOutput<Schema, 'secrets', { fields: ['value'] }>>().toEqualTypeOf<{
			value: '**********' | null;
		}>();

		createItem<Schema, 'secrets', any>('secrets', { value: { token: 'foo' } });

		// @ts-expect-error object fields cannot round-trip the mask
		createItem<Schema, 'secrets', any>('secrets', { value: '**********' });
	});
});
