import { useEnv } from '@directus/env';
import type { Accountability } from '@directus/types';
import type { Request } from 'express';
import { describe, expect, test, vi } from 'vitest';
import { createDefaultAccountability } from '../permissions/utils/create-default-accountability.js';
import { mockEnv } from '../test-utils/env.js';
import { getCacheControlHeader } from './get-cache-headers.js';

vi.mock('@directus/env');

type Scenario = {
	name: string;
	input: {
		env: Record<string, any>;
		headers: Record<string, string>;
		accountability: Accountability | null;
		ttl?: number;
		globalCacheSettings: boolean;
		personalized: boolean;
	};
	output: string;
};

const scenarios: Scenario[] = [
	// Test the cache-control header
	{
		name: 'when cache-Control header includes no-store',
		input: {
			env: { CACHE_SKIP_ALLOWED: true },
			headers: { 'Cache-Control': 'no-store' },
			accountability: null,
			ttl: 5678910,
			globalCacheSettings: false,
			personalized: false,
		},
		output: 'no-store',
	},
	{
		name: 'when cache-Control header does not include no-store',
		input: {
			env: { CACHE_SKIP_ALLOWED: true },
			headers: { other: 'value' },
			accountability: null,
			ttl: 5678910,
			globalCacheSettings: false,
			personalized: false,
		},
		output: 'max-age=5679',
	},

	// Test the ttl value
	{
		name: 'when ttl is undefined',
		input: {
			env: {},
			headers: {},
			accountability: null,
			globalCacheSettings: false,
			personalized: false,
		},
		output: 'no-cache',
	},
	{
		name: 'when ttl is < 0',
		input: {
			env: {},
			headers: {},
			accountability: null,
			ttl: -1,
			globalCacheSettings: false,
			personalized: false,
		},
		output: 'no-cache',
	},
	{
		name: 'when ttl is 0',
		input: {
			env: {},
			headers: {},
			accountability: null,
			ttl: 0,
			globalCacheSettings: false,
			personalized: false,
		},
		output: 'max-age=0',
	},

	// Test CACHE_AUTO_PURGE env for no-cache
	{
		name: 'when CACHE_AUTO_PURGE is true and globalCacheSettings is true',
		input: {
			env: {
				CACHE_AUTO_PURGE: true,
			},
			headers: {},
			accountability: null,
			ttl: 5678910,
			globalCacheSettings: true,
			personalized: false,
		},
		output: 'no-cache',
	},
	{
		name: 'when CACHE_AUTO_PURGE is true and globalCacheSettings is false',
		input: {
			env: {
				CACHE_AUTO_PURGE: true,
			},
			headers: {},
			accountability: null,
			ttl: 5678910,
			globalCacheSettings: false,
			personalized: false,
		},
		output: 'max-age=5679',
	},
	{
		name: 'when CACHE_AUTO_PURGE is false and globalCacheSettings is true',
		input: {
			env: {
				CACHE_AUTO_PURGE: false,
			},
			headers: {},
			accountability: null,
			ttl: 5678910,
			globalCacheSettings: true,
			personalized: false,
		},
		output: 'max-age=5679',
	},

	// Test personalized
	{
		name: 'when personalized is true and the request is unauthenticated',
		input: {
			env: {},
			headers: {},
			accountability: createDefaultAccountability(),
			ttl: 5678910,
			globalCacheSettings: false,
			personalized: true,
		},
		output: 'public, max-age=5679',
	},
	{
		name: 'when personalized is true and accountability is null',
		input: {
			env: {},
			headers: {},
			accountability: null,
			ttl: 5678910,
			globalCacheSettings: false,
			personalized: true,
		},
		output: 'private, max-age=5679',
	},
	{
		name: 'when personalized is true and accountability is provided',
		input: {
			env: {},
			headers: {},
			accountability: {
				role: '7efc7413-7ffe-4e6f-a0ac-687bbf9f8076',
			} as Accountability,
			ttl: 5678910,
			globalCacheSettings: false,
			personalized: true,
		},
		output: 'private, max-age=5679',
	},
	{
		name: 'when personalized is true and accountability with missing role is provided',
		input: {
			env: {},
			headers: {},
			accountability: {} as Accountability,
			ttl: 5678910,
			globalCacheSettings: false,
			personalized: true,
		},
		output: 'private, max-age=5679',
	},
	{
		// A user can hold policies attached directly through `directus_access`, so an authenticated
		// request is not public just because it carries no role
		name: 'when personalized is true and a role-less user is authenticated',
		input: {
			env: {},
			headers: {},
			accountability: createDefaultAccountability({ user: '8a1e1e35-3a0e-4d18-9f0c-2f0f5a6f7b21' }),
			ttl: 5678910,
			globalCacheSettings: false,
			personalized: true,
		},
		output: 'private, max-age=5679',
	},
	{
		name: 'when personalized is true and a role-less user is authenticated through assets',
		input: {
			env: {},
			headers: {},
			accountability: createDefaultAccountability({
				user: '8a1e1e35-3a0e-4d18-9f0c-2f0f5a6f7b21',
				app: true,
			}),
			ttl: 5678910,
			globalCacheSettings: false,
			personalized: true,
		},
		output: 'private, max-age=5679',
	},

	// Test CACHE_CONTROL_S_MAXAGE env for s-maxage flag
	{
		name: 'when globalCacheSettings is true and CACHE_CONTROL_S_MAXAGE is set',
		input: {
			env: {
				CACHE_CONTROL_S_MAXAGE: 123456,
			},
			headers: {},
			accountability: null,
			ttl: 5678910,
			globalCacheSettings: true,
			personalized: false,
		},
		output: 'max-age=5679, s-maxage=123456',
	},
	{
		name: 'when globalCacheSettings is true and CACHE_CONTROL_S_MAXAGE is disabled',
		input: {
			env: { CACHE_CONTROL_S_MAXAGE: -1 },
			headers: {},
			accountability: null,
			ttl: 5678910,
			globalCacheSettings: true,
			personalized: false,
		},
		output: 'max-age=5679',
	},
];

describe('get cache headers', () => {
	for (const scenario of scenarios) {
		test(scenario.name, () => {
			const mockRequest = {
				headers: scenario.input.headers as any,
				accountability: scenario.input.accountability,
				get: vi.fn().mockImplementation((header) => {
					const matchingKey = Object.keys(scenario.input.headers as any).find((key) => key.toLowerCase() === header);
					return matchingKey ? (scenario.input.headers as any)?.[matchingKey] : undefined;
				}),
			} as Partial<Request>;

			vi.mocked(useEnv).mockReturnValue(mockEnv(scenario.input.env));

			const { ttl, globalCacheSettings, personalized } = scenario.input;

			expect(getCacheControlHeader(mockRequest as Request, ttl, globalCacheSettings, personalized)).toEqual(
				scenario.output,
			);
		});
	}
});
