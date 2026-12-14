import { useEnv } from '@directus/env';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { getServerInfo } from './server-info.js';

vi.mock('@directus/env');

beforeEach(() => {
	vi.mocked(useEnv).mockReturnValue({ PUBLIC_URL: 'https://directus.example.com' } as any);
});

describe('getServerInfo', () => {
	test('uses Directus defaults and PUBLIC_URL when the project has no branding', () => {
		const info = getServerInfo();

		expect(info).toEqual({
			name: 'directus',
			title: 'Directus',
			version: expect.any(String),
			websiteUrl: 'https://directus.example.com',
			description: expect.any(String),
		});
	});

	test('brands the server with the project settings', () => {
		const info = getServerInfo({
			name: 'Acme CMS',
			descriptor: 'Marketing content',
			url: 'https://acme.example.com',
			icon: Buffer.from('png'),
		});

		expect(info).toMatchObject({
			name: 'directus',
			title: 'Acme CMS',
			description: 'Marketing content',
			websiteUrl: 'https://acme.example.com',
			icons: [{ src: 'data:image/png;base64,cG5n', mimeType: 'image/png', sizes: ['64x64'] }],
		});
	});

	test.each(['example.org/docs', 'javascript:alert(1)', 'https://'])(
		'falls back to PUBLIC_URL for website %j',
		(url) => {
			expect(getServerInfo({ url }).websiteUrl).toBe('https://directus.example.com');
		},
	);

	test('leaves the website out when neither URL is absolute', () => {
		vi.mocked(useEnv).mockReturnValue({ PUBLIC_URL: '/' } as any);

		expect(getServerInfo()).not.toHaveProperty('websiteUrl');
	});
});
