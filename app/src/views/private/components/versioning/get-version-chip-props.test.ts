import { VERSION_KEY_DRAFT } from '@directus/constants';
import { expect, it } from 'vitest';
import { getVersionChipProps } from './get-version-chip-props';

it.each([
	{ name: 'the main item', version: null, expected: { variant: 'published' } },
	{ name: 'the draft', version: { key: VERSION_KEY_DRAFT, name: null }, expected: { variant: 'draft' } },
	{
		name: 'a named version',
		version: { key: 'spring-sale', name: 'Spring Sale 2027' },
		expected: { variant: 'version', label: 'Spring Sale 2027' },
	},
])('returns the chip props for $name', ({ version, expected }) => {
	expect(getVersionChipProps(version)).toEqual(expected);
});
