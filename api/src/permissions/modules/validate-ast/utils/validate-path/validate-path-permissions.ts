import { VERSION_FIELD } from '../../../../../services/version-tables/constants.js';
import type { Rule } from '../../../../types.js';
import { createCollectionForbiddenError, createFieldsForbiddenError } from '../../../../utils/create-error.js';

/**
 * Throws if the rules, combined, don't grant access to the collection or any of the fields. Version system fields,
 * `directus_version.<key>`, aren't fields of the collection and only require access to it.
 */
export function validatePathPermissions(path: string, collection: string, fields: Iterable<string>, rules: Rule[]) {
	if (rules.length === 0) {
		throw createCollectionForbiddenError(path, collection);
	}

	if (rules.some((rule) => rule.fields.has('*'))) return;

	const forbiddenFields = [...fields].filter(
		(field) => !field.startsWith(`${VERSION_FIELD}.`) && !rules.some((rule) => rule.fields.has(field)),
	);

	if (forbiddenFields.length > 0) {
		throw createFieldsForbiddenError(path, collection, forbiddenFields);
	}
}
