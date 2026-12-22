import { VERSION_KEY_DRAFT } from '@directus/constants';
import type { ContentVersion } from '@directus/types';
import type { VersionChipVariant } from './types';
import { getVersionDisplayName } from '@/utils/get-version-display-name';

export function getVersionChipProps(version: Pick<ContentVersion, 'key' | 'name'> | null): {
	variant: VersionChipVariant;
	label?: string;
} {
	if (version === null) return { variant: 'published' };
	if (version.key === VERSION_KEY_DRAFT) return { variant: 'draft' };
	return { variant: 'version', label: getVersionDisplayName(version) };
}
