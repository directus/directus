import pkg from '../../../package.json' with { type: 'json' };

export default function getSdkVersion(): string {
	return pkg.version;
}
