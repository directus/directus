import { URL } from 'node:url';

export class Url {
	protocol: string | null;
	host: string | null;
	port: string | null;
	path: string[];
	query: Record<string, string>;
	hash: string | null;
	hasTrailingSlash: boolean;

	constructor(url: string) {
		const parsedUrl = new URL(url, 'http://localhost');

		const isProtocolRelative = /^\/\//.test(url);
		const isRootRelative = /^\/$|^\/[^/]/.test(url);
		const isPathRelative = /^\./.test(url);

		this.protocol =
			!isProtocolRelative && !isRootRelative && !isPathRelative
				? parsedUrl.protocol.substring(0, parsedUrl.protocol.length - 1)
				: null;

		this.host = !isRootRelative && !isPathRelative ? parsedUrl.hostname : null;
		this.port = parsedUrl.port !== '' ? parsedUrl.port : null;
		this.path = parsedUrl.pathname.split('/').filter((p) => p !== '');
		this.query = Object.fromEntries(parsedUrl.searchParams.entries());
		this.hash = parsedUrl.hash !== '' ? parsedUrl.hash.substring(1) : null;

		this.hasTrailingSlash = parsedUrl.pathname.length > 1 ? parsedUrl.pathname.endsWith('/') : url.endsWith('/');
	}

	public isAbsolute(): boolean {
		return this.protocol !== null && this.host !== null;
	}

	public isProtocolRelative(): boolean {
		return this.protocol === null && this.host !== null;
	}

	public isRootRelative(): boolean {
		return this.protocol === null && this.host === null;
	}

	public addPath(...paths: (string | number)[]): Url {
		const pathToAdd = paths.flatMap((p) => String(p).split('/')).filter((p) => p !== '');

		for (const pathSegment of pathToAdd) {
			if (pathSegment === '..') {
				this.path.pop();
			} else if (pathSegment !== '.') {
				this.path.push(pathSegment);
			}
		}

		const lastPath = paths.at(-1);

		if (pathToAdd.length > 0 && lastPath !== '.' && lastPath !== '..') {
			this.hasTrailingSlash = typeof lastPath === 'string' && lastPath.endsWith('/');
		}

		return this;
	}

	public setQuery(key: string, value: string): Url {
		this.query[key] = value;

		return this;
	}

	public toString({ rootRelative } = { rootRelative: false }): string {
		const protocol = this.protocol !== null ? `${this.protocol}:` : '';
		const host = this.host ?? '';
		const port = this.port !== null ? `:${this.port}` : '';
		const origin = `${this.host !== null ? `${protocol}//` : ''}${host}${port}`;

		const path = this.path.length ? `/${this.path.join('/')}` : '';

		const trailingSlash = this.hasTrailingSlash ? '/' : '';

		const query = Object.keys(this.query).length !== 0 ? `?${new URLSearchParams(this.query).toString()}` : '';

		const hash = this.hash !== null ? `#${this.hash}` : '';

		return `${!rootRelative ? origin : ''}${path}${trailingSlash}${query}${hash}`;
	}
}

/**
 * Why a PUBLIC_URL can't be used as written for links handed to other apps (like MCP OAuth metadata and redirects),
 * or null when it can. Paths get appended to it as is, so it must already be in the form `new URL()` produces.
 */
export function getPublicUrlProblem(value: unknown): string | null {
	const url = String(value);
	const authority = /^https?:\/\/([^/?#]+)/i.exec(url)?.[1];

	if (!authority) return 'must start with http:// or https:// and a host, like https://cms.example.com';

	if (/[^\x21-\x7e]/.test(url))
		return "can't have spaces or non-ASCII characters. Use punycode for international domains";

	if (!URL.canParse(url) || authority.endsWith(':')) return 'has a host or port that is not valid';

	if (/[?#]/.test(url)) return "can't have a query string (?) or fragment (#)";

	const { protocol, host, port, pathname, username, password } = new URL(url);

	if (username || password || authority.includes('@')) return "can't include a username or password";

	if (!port && /:\d+$/.test(authority)) return "can't include the default port (:80 or :443)";

	if (pathname.includes('//')) return "can't have empty path segments (//)";

	// MCP clients lowercase the scheme and host before sending them back, and OAuth compares the resource URL exactly
	const prefix = url.slice(0, protocol.length + 2 + authority.length);

	if (prefix !== prefix.toLowerCase()) return 'must use lowercase letters in the scheme and host';

	const canonical = `${protocol}//${host}${pathname}`;

	if (url !== canonical && !(pathname === '/' && `${url}/` === canonical)) {
		return "can't have backslashes, ../ segments, or other characters that get rewritten. Use the URL as a browser shows it";
	}

	return null;
}
