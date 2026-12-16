import { describe, expect, test } from 'vitest';
import { renderConsentPage, renderErrorPage } from './oauth-consent-page.js';

const baseOpts = {
	projectName: 'Test Project',
	projectColor: '#6644ff',
	logoUrl: null,
	appearance: 'auto',
};

const baseData = {
	clientName: 'Test Client',
	redirectUri: 'https://example.com/callback',
	scope: 'mcp:access',
	signedParams: 'test-jwt',
	decisionUrl: 'https://example.com/decision',
	registrationType: 'dcr' as const,
};

describe('consent page escaping', () => {
	test('clientName with script tag is HTML-escaped', async () => {
		const html = await renderConsentPage({ ...baseData, clientName: '<script>alert("xss")</script>' }, baseOpts);
		expect(html).not.toContain('<script>alert');
		expect(html).toContain('&lt;script&gt;');
	});

	test('redirectUri with HTML tags is escaped', async () => {
		const html = await renderConsentPage({ ...baseData, redirectUri: '<img src=x onerror=alert(1)>' }, baseOpts);
		expect(html).not.toContain('<img src=x');
		expect(html).toContain('&lt;img');
	});

	test('themeAttr renders correctly as raw', async () => {
		const html = await renderConsentPage(baseData, { ...baseOpts, appearance: 'dark' });
		expect(html).toContain('data-theme="dark"');
	});

	test('custom logoUrl renders via structural img with escaped alt', async () => {
		const html = await renderConsentPage(baseData, {
			...baseOpts,
			projectName: 'Name "with" quotes',
			logoUrl: 'https://example.com/logo.png',
		});

		expect(html).toContain('<img');
		expect(html).toContain('src="https://example.com/logo.png"');
		// alt attribute should have quotes escaped (Liquid uses &#34; for double quotes)
		expect(html).not.toContain('alt="Name "with"');
		expect(html).toContain('&#34;');
	});

	test('projectColor with CSS injection falls back to default', async () => {
		const html = await renderConsentPage(baseData, {
			...baseOpts,
			projectColor: 'red; background: url(evil)',
		});

		expect(html).toContain('--project-color: #6644ff');
	});
});

describe('consent page account', () => {
	test('shows the signed-in account, escaped', async () => {
		const html = await renderConsentPage(baseData, {
			...baseOpts,
			account: { name: '<b>Jane</b>', email: 'jane@example.com' },
		});

		expect(html).toContain('Signed in as <strong>&lt;b&gt;Jane&lt;/b&gt;</strong>');
		expect(html).toContain('jane@example.com');
	});

	test('omits the account line without a signed-in user', async () => {
		const html = await renderConsentPage(baseData, baseOpts);
		expect(html).not.toContain('Signed in as');
	});
});

describe('text on the project color', () => {
	test.each([
		['#6644ff', '#6644ff', '#fff'],
		['#000', '#000', '#fff'],
		['#0000', '#000', '#fff'],
		['#ffffff', '#ffffff', '#172940'],
		['#ffffff00', '#ffffff', '#172940'],
		['#fe0', '#fe0', '#172940'],
		['#ffe066cc', '#ffe066', '#172940'],
	])('%s normalizes to %s and gets %s text and logo', async (projectColor, expectedBg, expectedInk) => {
		const html = await renderConsentPage(baseData, { ...baseOpts, projectColor });

		expect(html).toContain(`--project-color: ${expectedBg};`);
		expect(html).toContain(`--on-project-color: ${expectedInk};`);
		expect(html).toContain(encodeURIComponent(`fill="${expectedInk}"`));
	});
});

describe('consent page delete capability', () => {
	test('omits delete wording when allowDeletes is false or unset', async () => {
		const html = await renderConsentPage(baseData, baseOpts);
		expect(html).toContain('read and change content');
		expect(html).not.toContain('and delete content');
	});

	test('includes delete wording when allowDeletes is true', async () => {
		const html = await renderConsentPage(baseData, { ...baseOpts, allowDeletes: true });
		expect(html).toContain('read, change, and delete content');
	});
});

describe('error page escaping', () => {
	test('description with HTML is escaped', async () => {
		const html = await renderErrorPage('<img src=x onerror=alert(1)>', baseOpts);
		expect(html).not.toContain('<img src=x');
		expect(html).toContain('&lt;img');
	});

	test('renders shared warning icon in consent and error pages', async () => {
		const consentHtml = await renderConsentPage(
			{ ...baseData, registrationType: 'dcr', redirectIndicator: 'localhost' },
			baseOpts,
		);

		const errorHtml = await renderErrorPage('Something went wrong', baseOpts);

		expect(consentHtml).toContain('<svg aria-hidden="true" viewBox="0 0 24 24"');
		expect(errorHtml).toContain('<svg aria-hidden="true" viewBox="0 0 24 24"');
	});
});
