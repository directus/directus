import { REGEX_BETWEEN_PARENS } from '@directus/constants';
import type { Query } from '@directus/types';
import { parseFilterFunctionPath } from '@directus/utils';
import { applyFunctionToColumnName } from '../../../utils/apply-function-to-column-name.js';
import { parseFilterKey } from '../../../utils/parse-filter-key.js';
import { splitFieldPath } from '../../../utils/split-field-path.js';
import { parseJsonFunction } from '../../helpers/fn/json/parse-function.js';
import type { BuildContext } from '../build-ast.js';
import { findRelation } from '../utils/find-relation.js';

/**
 * A requested field key, classified by what it reads. A column's `resultKey` is its key in the result: an alias as
 * written, any other key with its function applied (e.g. `published_on_year` for `year(published_on)`).
 */
export type ClassifiedField =
	/** A field, with an optional column function (e.g. `title`, `year(date)`) */
	| { type: 'field'; fieldKey: string; field: string; fn: string | null; resultKey: string }
	/** A value inside a json field (e.g. `json(data, a)`) */
	| { type: 'json'; fieldKey: string; name: string; field: string; path: string; resultKey: string }
	/**
	 * A count of an o2m field's related rows (e.g. `count(comments)`), `counted` being that field and their collection.
	 * `field` is parsed like a plain key's, so it names no field when the argument nests parentheses
	 */
	| {
			type: 'count';
			fieldKey: string;
			name: string;
			field: string;
			counted: { field: string; collection: string };
			resultKey: string;
	  }
	/** A relational field, with the path below it if any (e.g. `comments`, `author.name`, `item:pages.title`) */
	| { type: 'relational'; root: string; scope: string | null; rest: string | null }
	/** An a2o field scoped to one collection, without a path (e.g. `item:pages`) */
	| { type: 'scope'; root: string; scope: string };

/**
 * Classifies a requested field key, alias applied, against the schema. Checks nothing against the read rules. A
 * relational key is split as written, so an aliased relation keeps the alias as its root, but a relational function
 * path is split as its alias resolves (alias `t: 'author.year(name)'` has the root `author`).
 */
export function classifyField(
	ctx: BuildContext,
	collection: string,
	fieldKey: string,
	alias: Query['alias'],
): ClassifiedField {
	const isAlias = !!alias && fieldKey in alias;
	const name = parseFilterFunctionPath(isAlias ? alias[fieldKey]! : fieldKey);
	const resultKey = () => (isAlias ? fieldKey : applyFunctionToColumnName(fieldKey));
	const isFunctionCall = name.includes('(') && name.includes(')');

	if (isFunctionCall) {
		const functionName = name.split('(')[0]!;
		const columnName = name.match(REGEX_BETWEEN_PARENS)![1]!;
		const info = ctx.schema.collections[collection]!.fields[columnName];

		if (functionName === 'count' && info?.type === 'alias') {
			const counted = ctx.schema.relations.find(
				(relation) => relation.related_collection === collection && relation.meta?.one_field === columnName,
			);

			if (counted) {
				return {
					type: 'count',
					fieldKey,
					name,
					field: parseFilterKey(name).fieldName,
					counted: { field: columnName, collection: counted.collection },
					resultKey: resultKey(),
				};
			}
		}

		if (functionName === 'json') {
			const { field, path } = parseJsonFunction(name);
			return { type: 'json', fieldKey, name, field, path, resultKey: resultKey() };
		}
	}

	const isRelationalFunctionCall = isFunctionCall && name.includes('.') && name.indexOf('.') < name.indexOf('(');

	if ((!isFunctionCall || isRelationalFunctionCall) && (name.includes('.') || isO2MField(ctx, collection, name))) {
		const [first, ...rest] = splitFieldPath(isFunctionCall ? name : fieldKey);
		const [root, scope] = first!.split(':');

		return { type: 'relational', root: root!, scope: scope || null, rest: rest.length > 0 ? rest.join('.') : null };
	}

	if (name.includes(':')) {
		const [root, scope] = name.split(':') as [string, string];
		return { type: 'scope', root, scope };
	}

	const { fieldName, functionName } = parseFilterKey(name);

	return { type: 'field', fieldKey, field: fieldName, fn: functionName || null, resultKey: resultKey() };
}

function isO2MField(ctx: BuildContext, collection: string, field: string): boolean {
	const relation = findRelation(ctx.schema, collection, field);
	return !!relation && relation.related_collection === collection && relation.meta?.one_field === field;
}
