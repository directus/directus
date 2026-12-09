import type { SchemaOverview } from '@directus/types';
import { VERSION_FIELD } from '../../../../../services/version-tables/constants.js';
import { isVersionSystemField } from '../../../../../versioning/fields.js';
import { createCollectionForbiddenError, createFieldsForbiddenError } from './create-error.js';

/**
 * Throws if the collection or any of the fields don't exist, including version system fields, `directus_version.<key>`,
 * which aren't fields of the collection
 */
export function validatePathExistence(path: string, collection: string, fields: Set<string>, schema: SchemaOverview) {
	const collectionInfo = schema.collections[collection];

	if (collectionInfo === undefined) {
		throw createCollectionForbiddenError(path, collection);
	}

	const nonExistentFields = Array.from(fields).filter((field) =>
		field.startsWith(`${VERSION_FIELD}.`) ? !isVersionSystemField(field) : collectionInfo.fields[field] === undefined,
	);

	if (nonExistentFields.length > 0) {
		throw createFieldsForbiddenError(path, collection, nonExistentFields);
	}
}
