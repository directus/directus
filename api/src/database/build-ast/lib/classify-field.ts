import type { Query } from '@directus/types';
import { getRelation, parseFilterFunctionPath } from '@directus/utils';
import { applyFunctionToColumnName } from '../../../utils/apply-function-to-column-name.js';
import { parseFilterKey } from '../../../utils/parse-filter-key.js';
import { splitFieldPath } from '../../../utils/split-field-path.js';
import { parseJsonFunction } from '../../helpers/fn/json/parse-function.js';
import type { BuildContext } from '../build-ast.js';

/**
 * A requested field key, classified by what it reads. A column's `name` is its key with the alias resolved, `field` the
 * field it reads, and `resultKey` its key in the result: an alias as written, any other key with its function applied
 * (e.g. `published_on_year` for `year(published_on)`).
 */
export type ClassifiedField =
	/** A field, with an optional column function (e.g. `title`, `year(date)`, `count(comments)`) */
	| { type: 'field'; fieldKey: string; name: string; field: string; resultKey: string }
	/** A value inside a json field (e.g. `json(data, a)`) */
	| { type: 'json'; fieldKey: string; name: string; field: string; resultKey: string }
	/**
	 * A relational field, with its a2o collection scope and the path below it if any (e.g. `comments`, `author.name`,
	 * `item:pages`, `item:pages.title`)
	 */
	| { type: 'relational'; root: string; scope: string | null; rest: string | null };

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
	const { fieldName, functionName } = parseFilterKey(name);

	if (functionName === 'json') {
		const { field } = parseJsonFunction(name);
		return { type: 'json', fieldKey, name, field, resultKey: resultKey() };
	}

	const isFunctionCall = name.includes('(') && name.includes(')');
	const isRelationalFunctionCall = isFunctionCall && name.includes('.') && name.indexOf('.') < name.indexOf('(');

	if ((!isFunctionCall || isRelationalFunctionCall) && (name.includes('.') || isO2MField(ctx, collection, name))) {
		const [first, ...rest] = splitFieldPath(isFunctionCall ? name : fieldKey);
		return { type: 'relational', ...splitScope(first!), rest: rest.length > 0 ? rest.join('.') : null };
	}

	if (name.includes(':')) return { type: 'relational', ...splitScope(name), rest: null };

	return { type: 'field', fieldKey, name, field: fieldName, resultKey: resultKey() };
}

/** Splits `root:scope` at the first colon, keeping a scope that names no collection or more than one as written */
function splitScope(key: string): { root: string; scope: string | null } {
	const colon = key.indexOf(':');
	return colon === -1 ? { root: key, scope: null } : { root: key.slice(0, colon), scope: key.slice(colon + 1) };
}

function isO2MField(ctx: BuildContext, collection: string, field: string): boolean {
	const relation = getRelation(ctx.schema.relations, collection, field);
	return !!relation && relation.related_collection === collection && relation.meta?.one_field === field;
}
