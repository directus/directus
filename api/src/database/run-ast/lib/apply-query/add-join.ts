import { InvalidQueryError } from '@directus/errors';
import type { SchemaOverview } from '@directus/types';
import { getRelationInfo } from '@directus/utils';
import type { Knex } from 'knex';
import { clone } from 'lodash-es';
import { VERSION_REFERENCE_PREFIX, VERSION_SYSTEM_FIELDS } from '../../../../services/version-tables/constants.js';
import { isUnionCollection } from '../../../../services/version-tables/utils.js';
import type { AliasMap } from '../../../../utils/get-column-path.js';
import { getA2ORelatedCollection, isPublishedVersionRelation } from '../../../../versioning/schema.js';
import { getHelpers } from '../../../helpers/index.js';
import { generateJoinAlias } from '../../utils/generate-alias.js';

/**
 * Apply a given filter object to the Knex QueryBuilder instance.
 *
 * Relational nested filters, like the following example:
 *
 * ```json
 * // Fetch pages that have articles written by Rijk
 *
 * {
 *   "articles": {
 *     "author": {
 *       "name": {
 *         "_eq": "Rijk"
 *       }
 *     }
 *   }
 * }
 * ```
 *
 * are handled by joining the nested tables, and using a where statement on the top level on the
 * nested field through the join. This allows us to filter the top level items based on nested data.
 * The where on the root is done with a subquery to prevent duplicates, any nested joins are done
 * with aliases to prevent naming conflicts.
 *
 * The output SQL for the above would look something like:
 *
 * ```sql
 * SELECT *
 * FROM pages
 * WHERE
 *   pages.id in (
 *     SELECT articles.page_id AS page_id
 *     FROM articles
 *     LEFT JOIN authors AS xviqp ON articles.author = xviqp.id
 *     WHERE xviqp.name = 'Rijk'
 *   )
 * ```
 */

type AddJoinProps = {
	path: string[];
	collection: string;
	aliasMap: AliasMap;
	rootQuery: Knex.QueryBuilder;
	schema: SchemaOverview;
	knex: Knex;
};

export function addJoin({ path, collection, aliasMap, rootQuery, schema, knex }: AddJoinProps) {
	let hasMultiRelational = false;
	let isJoinAdded = false;

	path = clone(path);
	followRelation(path);

	return { hasMultiRelational, isJoinAdded };

	function followRelation(pathParts: string[], parentCollection: string = collection, parentFields?: string) {
		/**
		 * For A2M fields, the path can contain an optional collection scope <field>:<scope>
		 */
		const pathRoot = pathParts[0]!.split(':')[0]!;

		const { relation, relationType } = getRelationInfo(schema.relations, parentCollection, pathRoot);

		if (!relation) {
			return;
		}

		const existingAlias = parentFields
			? aliasMap[`${parentFields}.${pathParts[0]}`]?.alias
			: aliasMap[pathParts[0]!]?.alias;

		if (!existingAlias) {
			const alias = generateJoinAlias(parentCollection, pathParts, relationType, parentFields);
			const aliasKey = parentFields ? `${parentFields}.${pathParts[0]}` : pathParts[0]!;
			const aliasedParentCollection = aliasMap[parentFields ?? '']?.alias || parentCollection;

			aliasMap[aliasKey] = { alias, collection: '' };

			if (relationType === 'm2o') {
				rootQuery.leftJoin(
					{ [alias]: relation.related_collection! },
					`${aliasedParentCollection}.${relation.field}`,
					`${alias}.${schema.collections[relation.related_collection!]!.primary}`,
				);

				aliasMap[aliasKey]!.collection = relation.related_collection!;

				isJoinAdded = true;
			} else if (relationType === 'a2o') {
				const pathScope = pathParts[0]!.split(':')[1];

				if (!pathScope) {
					throw new InvalidQueryError({
						reason: `You have to provide a collection scope when sorting or filtering on a many-to-any item`,
					});
				}

				const relatedCollection = getA2ORelatedCollection(schema, relation, pathScope);
				const relatedPrimary = `${alias}.${schema.collections[relatedCollection]!.primary}`;

				rootQuery.leftJoin({ [alias]: relatedCollection }, (joinClause) => {
					joinClause.onVal(`${aliasedParentCollection}.${relation.meta!.one_collection_field!}`, '=', pathScope).andOn(
						`${aliasedParentCollection}.${relation.field}`,
						'=',
						// Version references are integers like the version ids, other a2o fields store keys as strings
						isUnionCollection(relation.collection) && relation.field.startsWith(VERSION_REFERENCE_PREFIX)
							? relatedPrimary
							: knex.raw(getHelpers(knex).schema.castA2oPrimaryKey(), relatedPrimary),
					);
				});

				aliasMap[aliasKey]!.collection = relatedCollection;

				isJoinAdded = true;
			} else if (relationType === 'o2a') {
				rootQuery.leftJoin({ [alias]: relation.collection }, (joinClause) => {
					joinClause
						.onVal(`${alias}.${relation.meta!.one_collection_field!}`, '=', parentCollection)
						.andOn(
							`${alias}.${relation.field}`,
							'=',
							knex.raw(
								getHelpers(knex).schema.castA2oPrimaryKey(),
								`${aliasedParentCollection}.${schema.collections[parentCollection]!.primary}`,
							),
						);
				});

				aliasMap[aliasKey]!.collection = relation.collection;

				hasMultiRelational = true;
				isJoinAdded = true;
			} else if (relationType === 'o2m') {
				const isPublishedVersion = isPublishedVersionRelation(relation);

				rootQuery.leftJoin({ [alias]: relation.collection }, (joinClause) => {
					joinClause.on(
						`${aliasedParentCollection}.${schema.collections[relation.related_collection!]!.primary}`,
						'=',
						`${alias}.${relation.field}`,
					);

					if (isPublishedVersion) {
						joinClause.andOnVal(`${alias}.${VERSION_SYSTEM_FIELDS.type}`, '=', 'published');
					} else if (isUnionCollection(relation.related_collection!)) {
						// Versions share the key of their live item, but only the live item is related
						joinClause.andOnVal(`${aliasedParentCollection}.${VERSION_SYSTEM_FIELDS.type}`, '=', 'published');
					}
				});

				aliasMap[aliasKey]!.collection = relation.collection;

				// A live item has at most one published version, so that join doesn't multiply the rows
				hasMultiRelational ||= !isPublishedVersion;
				isJoinAdded = true;
			}
		}

		let parent: string;

		if (relationType === 'm2o') {
			parent = relation.related_collection!;
		} else if (relationType === 'a2o') {
			const pathScope = pathParts[0]!.split(':')[1];

			if (!pathScope) {
				throw new InvalidQueryError({
					reason: `You have to provide a collection scope when sorting or filtering on a many-to-any item`,
				});
			}

			parent = getA2ORelatedCollection(schema, relation, pathScope);
		} else {
			parent = relation.collection;
		}

		if (pathParts.length > 1) {
			followRelation(pathParts.slice(1), parent, `${parentFields ? parentFields + '.' : ''}${pathParts[0]}`);
		}
	}
}
