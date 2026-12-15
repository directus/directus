import type { SchemaOverview } from '@directus/types';
import { VERSION_FIELD } from '../../../../../services/version-tables/constants.js';
import { isVersionFieldPath } from '../../../../../versioning/fields.js';
import { isShadowCollection } from '../../../../../versioning/schema.js';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../../../utils/create-error.js';

/**
 * Throws if the collection or any of the fields don't exist, including version system fields, `directus_version.<key>`,
 * which aren't fields of the collection. Shadow tables aren't collections of the schema and are skipped.
 */
export function validatePathExistence(schema: SchemaOverview, collection: string, fields: Set<string>, path: string) {
	if (isShadowCollection(schema, collection)) return;

	const collectionOverview = schema.collections[collection];

	if (collectionOverview === undefined) {
		throw createCollectionForbiddenError(path, collection);
	}

	const nonExistentFields = Array.from(fields).filter((field) =>
		field.startsWith(`${VERSION_FIELD}.`) ? !isVersionFieldPath(field) : collectionOverview.fields[field] === undefined,
	);

	if (nonExistentFields.length > 0) {
		throw createFieldsForbiddenError(path, collection, nonExistentFields);
	}
}
