# Reading versioned items

How the API reads live items together with their versions (`?version=true`), and how that differs from a normal read.
For how the shadow and link tables are created and kept in sync, see `services/version-tables/`.

## Terminology

| Term                  | Meaning                                                                                                                                                                             |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Live collection       | The regular table, e.g. `articles`. Holds the current (published) state of each item.                                                                                               |
| Shadow table          | `directus_shadow_<collection>`. One row per version, with the live columns plus the version system columns (`version_id`, `version_type`, …). Has no unique live primary key.       |
| Link table            | `directus_link_<collection>`. Keyed by the live primary key, holds the references of **live** items to versions of related items (e.g. a live tag linked to a draft of an article). |
| Version system fields | `id`, `name`, `type`, `date_created`, `date_updated`, `user_created`, `user_updated`. Stored as `version_<key>` columns, returned as `directus_version.<key>`.                      |
| Version reference     | A `version_ref_<field>` column that points to the `version_id` of a related shadow row, used next to the regular foreign key `<field>`.                                             |
| Union collection      | `directus_union_<collection>`. A collection that only exists in queries: a `UNION ALL` of the live items and their unpublished versions, with the live primary key.                 |

`version_type` is one of `draft`, `published` or `archived`. A live item **is** its published version, so the published
shadow row is never returned as a row of its own. Its system fields are attached to the live row instead.

## Entry points

- `ItemsService.readByQuery`: `version=true` and `collection.versioned` turn the read into a versioned read. A published
  version key reads the live items as usual, any other `version` value is rejected.
- `ItemsService.readOne`: with `version=true`, a key resolves to the live item, or its `archived` version once the live
  item is gone. It never resolves to a draft. Implemented as `readByQuery` with
  `{ id: { _eq: key }, directus_version: { type: { _in: ['published', 'archived'] } } }`.
- `MetaService`: `total_count` and `filter_count` count live items and versions through `ItemsService` with an
  `aggregate: { count: ['*'] }`, so they go through the same read.

From there, a read goes through the usual three steps. Each step has a versioning part:

```
buildAst ──► validateAst ──► runAst
  split query         validate        read from the union collection,
  annotate nodes      shadow access   link + merge nested rows,
                      inject cases    format directus_version
```

## 1. Schema: `createCollectionVersioning` and `getUnionSchema`

`getSchema` keeps shadow and link tables, and the relations stitched from their foreign keys, **apart from**
`schema.collections` / `schema.relations`, and builds `schema.versioning` from them with `createCollectionVersioning`
([schema.ts](./schema.ts)), so they never show up anywhere that lists the collections of the project:

```ts
schema.versioning['articles'] = {
	union: { collection: 'directus_union_articles', primary: 'id', fields: { … } },
	relations: [ … ],         // the relations of `articles`, re-pointed at the union collection
	shadow: CollectionOverview | null, // directus_shadow_articles
	link: CollectionOverview | null,   // directus_link_articles
	tableRelations: [ … ],    // relations of the shadow/link tables themselves
	referenceFields: ['version_ref_author'],
};
```

Every live collection gets an entry, versioned or not. A collection without version tables has `shadow: null` and
`link: null`, so its union collection only ever returns live rows. That keeps nested relations to unversioned
collections uniform.

The fields of the union collection are the live fields plus the system columns and the reference fields. Its primary key
is the live one, which versions share with the live item they belong to. Its relations are:

- every relation **from** the live collection, with `collection` swapped for the union collection,
- every relation **to** the live collection, with `related_collection` swapped,
- the `version_ref_*` relations of the shadow table, which the union collection takes over.

`getUnionSchema(schema)` returns a schema (cached per schema object) that adds the shadow tables, link tables and union
collections back as regular collections, together with their relations. It also adds a synthetic o2m "published version"
relation from each live collection to the published row of its shadow table (see `isPublishedVersionRelation`). `runAst`
swaps to this schema on versioned levels, so the existing query builder (`applyQuery`, `addJoin`, `applyFilter`, …) can
join and filter through all of them without knowing about versioning. The relations of the project come first in the
list, so a lookup that matches both a live and a union relation finds the live one.

## 2. `buildAst`: annotating the nodes

With `versioning: true`, every node keeps the query as requested, `directus_version.<key>` included. `validateAst` skips
the `directus_version` part of the paths of versioned levels, and `runAst` rewrites the query when it reads the level
(`rewriteVersionedQuery` in [query.ts](./query.ts)): `directus_version.<key>` maps to the `version_<key>` columns, and
relational filters are rewritten to also follow version references (see [filter.ts](./filter.ts) and "Filters" below).

Each level splits its own version system fields off its fields (`splitVersionFields`): `buildAst` for the root and
`parseFields` for the nodes it creates, before parsing their fields. They are remembered in `VersionedNode.fields`. A
relation that only requests version fields (`author.directus_version.id`) still gets its node, with no children.

`directus_version` is returned like an m2o relation to the version. As the split runs before wildcards are expanded,
each level sees the wildcard it was requested with: `directus_version` and `*` request the `id` key,
`directus_version.*` and `*.*` all keys. When `id` is the only key, `directus_version` is the id itself instead of an
object. `*.*` expands relations to `<relation>.*`, so related items get the version id.

The same place then marks the node as versioned (`getVersionedNode`). Every m2o, o2m and per collection a2o node gets
one, along with the `reference` column that links it to its parent:

| Node | `reference` lives on | Example                                                   |
| ---- | -------------------- | --------------------------------------------------------- |
| m2o  | the parent rows      | `articles.version_ref_author` → `directus_shadow_authors` |
| a2o  | the parent rows      | `posts.version_ref_item`                                  |
| o2m  | the related rows     | `tags.version_ref_article` → `directus_shadow_articles`   |

`reference` is `null` when the relevant table has no such column.

Aliases named like a system column, a reference field or `directus_version` are rejected, as they would overwrite the
columns used to link and format the rows.

## 3. `validateAst`: permissions

Live items are read with the permissions of the collection and versions with the ones of its shadow table: `injectCases`
limits each side's cases to its rows (`version_type = 'published'` or not), so a user without access to one side only
gets the rows of the other, and fields a row's side doesn't grant are returned as `null`.

`validateAst` checks the requirements of `getAccessRequirements`
(`permissions/modules/validate-ast/lib/access-requirements.ts`) the same way: on the rows of versioned levels, and on
the versions their filters reach through version references (`versioning.references`), the requirements are `versioned`,
and either the collection or its shadow table (`withShadowCollection`) may grant their fields.

Filters use the columns as they are, without the cases of the fields, so `rewriteFilter` limits the condition on each
field to the rows of the sides that grant it (`rewriteField`): live items and `published` versions with the rules of the
collection, other versions with the ones of its shadow table. A field only the collection grants matches
`version_type = 'published'`, one only the shadow table grants `version_type <> 'published'`, on the rows of the level
and on the referenced rows of the shadow tables alike. Live related items never match a field only the shadow table
grants. Sorts and aggregates still use the columns of both sides.

Version system fields aren't fields of the collection and only require access to it. Live items get the ones of their
published version, apart from `type`, which `getUnionSource` should only return where the shadow cases allow reading the
published version (not implemented yet, see the TODO-CEW there).

`injectCases` limits the rules of both sides to their kind of row, then builds the cases of the level from them like for
any other level:

```ts
// PUBLISHED = { version_type: { _eq: 'published' } }, UNPUBLISHED = { version_type: { _neq: 'published' } }
getCases([
	...liveRules.map((rule) => ({ ...rule, permissions: mergeFilters(rule.permissions, PUBLISHED) })),
	...shadowRules.map((rule) => ({ ...rule, permissions: mergeFilters(rule.permissions, UNPUBLISHED) })),
]);
```

A field one side can't read is returned as `null` on those rows, through the usual `CASE WHEN`. It's only skipped when
both sides grant the field without a filter. Search does the same per scope (`applySearch` searches live rows with the
live field permissions and version rows with the shadow ones).

## 4. `runAst`: reading a level

For a level with `versioning`, `applyVersionedRead` ([run.ts](./run.ts)) rewrites the level before the normal `run()`
logic continues:

1. `collection` becomes the union collection, and `source` becomes the `UNION ALL` subquery from `getUnionSource`
   ([source.ts](./source.ts)).
2. `query` is rewritten by `rewriteVersionedQuery`: filter, sort, group and aggregate map version system fields to their
   columns, and relational filters follow version references. The parent filter `applyParentFilters` added to the node
   is on raw columns already and stays as it is.
3. Nested nodes have their relation re-pointed at the union collection.
4. The live primary key, all system columns and all reference fields are always selected, because merging and formatting
   need them. Reference fields get the access cases of their m2o/a2o field, as they reveal the relation.

`getDBQuery` reads `from (<source>) as "directus_union_<collection>"` instead of `from "<collection>"`. The rest of the
level (`parseCurrentLevel`, permissions, `PayloadService`, nested reads) runs with the union schema.

After the nested nodes are merged, `formatVersionedLevel` moves the `version_*` columns under `directus_version`. It
also renames aggregated system columns to `directus_version.<key>`, and turns an m2o value that only references a
version into `{ directus_version: id }`.

### Row identity and live relations

Versions keep the primary key of their item: a draft of article 1 has `id = 1`, like the live article. Under the
versioning invariants, an archived version never shares its key with a live item, and drafts of new items may have none.
That has two consequences for the generic query code, which assumes the primary key names one row and is what live
relations point at.

**The key doesn't identify a row.** `getRowIdentity` identifies rows of a union collection by `version_id`, falling back
to the primary key for live items without a published version (their `version_id` is `NULL`). Live rows carry the
`version_id` of their published version, and published shadow rows aren't part of the union, so the pair is unique:

| Where                                      | Normal read                               | Versioned read                                                                                              |
| ------------------------------------------ | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Inner query (multi-relational sort/filter) | `select distinct "t"."id"` + join on `id` | `select distinct version_id, id` + join `on version_id = version_id or (id = id and both version_ids null)` |
| `row_number()` for o2m sorts               | `partition by "t"."id"`                   | `partition by "t"."version_id", "t"."id"`                                                                   |
| `group by` with case/when                  | `group by "t"."id"`                       | `group by version_id, id`                                                                                   |
| Deduplicated `count`                       | `count(distinct "t"."id")`                | `count(distinct version_id) + count(distinct case when version_id is null then id end)`                     |
| `countDistinct` on the primary key         | optimized to `count(id)`                  | not optimized, as `id` repeats                                                                              |

**Live relations only belong to the live row.** `tags.article` holds live article keys, so joining on the key alone
would also attach live tags to every draft of the article. Versions are linked to their related items through version
references instead. Wherever the generic code joins an o2m relation on the primary key of a union collection, it also
requires `version_type = 'published'` (checked with `isUnionCollection`):

| Where                              | Normal read                                        | Versioned read                                       |
| ---------------------------------- | -------------------------------------------------- | ---------------------------------------------------- |
| o2m join (`addJoin`)               | `left join tags on t.id = tags.article`            | `… and t.version_type = 'published'`                 |
| `_some`                            | `t.id in (select article from tags …)`             | `(t.id in (…) and t.version_type = 'published')`     |
| `_none`                            | `t.id not in (select article from tags …)`         | `(t.id not in (…) or t.version_type <> 'published')` |
| `count(tags)` (`_relationalCount`) | `(select count(*) from tags where article = t.id)` | `… and t.version_type = 'published'`                 |

### Nested relations

Nested nodes are still read with one query per node, scoped to the parent rows (`applyParentFilters`). A versioned node
is scoped with `applyVersionedParentFilter` instead of a plain `pk in (…)`:

- **m2o**: parents that link to a live item through the foreign key match that live item. Parents with `NULL` in the
  foreign key and a version reference match the referenced version:
  `(id in (…) and version_type = 'published') or version_id in (…)`.
- **o2m**: live parents match live related rows through the foreign key. Version parents match related rows whose
  `version_ref_<parent>` points at their `version_id`.
- **a2o**: like m2o, per related collection (`applyVersionedA2OParentFilter`).

`mergeVersionedM2O`, `mergeVersionedO2M` and `createVersionedA2OLookup` attach the related rows using the same rules,
m2o and a2o through one shared lookup (`createSingleRelatedLookup`). A reference to a **published** version resolves to
its live item.

## Link tables

A link table lets a **live** row belong to a **version** of its o2m parent, without changing the live row. It is keyed
by the live primary key and holds one `version_ref_<field>` per m2o relation of the collection to a versioned
collection. a2o relations have no o2m to link through, so their references only exist in the shadow table.

**When it exists.** A collection gets a link table if it has an m2o with a reverse o2m (`meta.one_field`) into a
versioned collection (`hasVersionedO2M` in [plan-version-tables.ts](../services/version-tables/plan-version-tables.ts)).
It doesn't matter whether the collection itself is versioned.

**When it's written.** Only when a version of the parent is saved with an o2m value that lists an existing live child by
key (`1` or `{ id: 1 }`). That child's link row then gets `version_ref_<m2o field>` = the parent's `version_id`. Any
other object in the o2m value creates a version of the child in its shadow table instead, which needs the child
collection to be versioned.

For an m2a `pages.blocks` with the junction `pages_blocks`, when a draft of a page is saved:

| Block in the draft's list            | Stored as                                                                   |
| ------------------------------------ | --------------------------------------------------------------------------- |
| Unchanged live junction row (a key)  | `directus_link_pages_blocks.version_ref_pages_id = <draft version_id>`      |
| New or changed junction row (object) | row in `directus_shadow_pages_blocks` with `version_ref_pages_id = <draft>` |

Publishing the parent sets the m2o of the linked live rows to the live parent and clears their link reference.

**Limitations.**

- Only references of m2o fields that have a reverse o2m are ever written. The link columns of other m2o fields stay
  `NULL`. Live rows can't reference a version of an m2o / a2o related item, only shadow rows can.
- A live row has one link row, so it can only belong to one version of its parent at a time. Linking it to a second
  version moves it there, and it disappears from the first one.
- A link table is only strictly needed when the child collection isn't versioned. A versioned child could store
  unchanged rows as versions in its shadow table instead.

## The source subquery

Every versioned level reads from this subquery. For `articles` (shadow table, no link table, m2o `author` to the
versioned `authors`):

```sql
select
  "articles"."id"                         as "id",
  "articles"."title"                      as "title",
  "articles"."author"                     as "author",
  "articles"."category"                   as "category",
  "published"."version_id"                as "version_id",
  "published"."version_name"              as "version_name",
  'published'                             as "version_type",
  "published"."version_date_created"      as "version_date_created",
  …                                                                -- other system columns of the published row
  NULL                                    as "version_ref_author"  -- from the link table, if there is one
from "articles"
  left join "directus_shadow_articles" as "published"
    on "published"."id" = "articles"."id" and "published"."version_type" = 'published'
union all
select
  "directus_shadow_articles"."id",
  "directus_shadow_articles"."title",
  "directus_shadow_articles"."author",
  NULL,                                                            -- column missing in the shadow table
  "directus_shadow_articles"."version_id",
  "directus_shadow_articles"."version_name",
  "directus_shadow_articles"."version_type",
  …
  "directus_shadow_articles"."version_ref_author"
from "directus_shadow_articles"
where not "directus_shadow_articles"."version_type" = 'published'
```

- Live rows take their version references from the **link table** (`left join "directus_link_<collection>"`). Version
  rows take them from the shadow table.
- Live items without a published shadow row get `NULL` system fields and `version_type = 'published'`.
- The version reference of an a2o field, `version_ref_item`, is an a2o relation of the union collection, scoped by the
  same collection field as the a2o field. `version_ref_item:authors` joins the shadow table of `authors` instead of
  `authors` itself (`getA2ORelatedCollection`):
  `left join "directus_shadow_authors" on T."collection" = 'authors' and T."version_ref_item" = "version_id"`.

The test snapshots in [read.test.ts](./read.test.ts) replace this subquery with its alias. The examples below do the
same.

## Filters

`rewriteFilter` ([filter.ts](./filter.ts)) rewrites the versioned filter against the union collection:

- `directus_version: { type: { _eq: 'draft' } }` → `version_type = 'draft'` on the row itself.
- **m2o / a2o** filters match the live related item **or** the referenced version:
  `{ _or: [{ author: F }, { _and: [{ author: { _null: true } }, { version_ref_author: F' }] }] }`, where `F'` is `F`
  applied to the shadow table (and can use system fields). a2o filters are scoped on both sides: `{ 'item:authors': F }`
  also matches `{ 'version_ref_item:authors': F' }`.
- **o2m** filters (`_some` / `_none` and nested fields) only follow the live relation, so they only match the live rows
  of the union collection (see "Row identity and live relations").
- **System fields on live related items** (rows read from the live table) are matched against their published version.
  Their `type` is always `published`, so a `type` condition (`_eq`, `_neq`, `_in`, `_nin`) results in either no
  condition or one that never matches (`pk in ()`). For a versioned collection, the other system fields go through a
  join on the synthetic published-version relation. An unversioned collection has no system columns, so filtering on any
  other system field throws.
- Logical operators below a relation are lifted above it (`nestFilter`), because the filter engine only follows the
  first key under a relation.

## Examples

All examples use the schema from `read.test.ts`: versioned `articles` (m2o `author`, o2m `tags`), `authors` and `tags`;
unversioned `categories` and `comments`. `T` stands for `"directus_union_articles"`.

### Plain read

`GET /items/articles?version=true&fields=id,title`

Normal read:

```sql
select "articles"."id", "articles"."title" from "articles" order by "articles"."id" asc limit 100
```

Versioned read: the same query, but on the source subquery. The system columns and the reference fields are always
selected:

```sql
select T."title", T."id",
  T."version_id", T."version_name", T."version_type", T."version_date_created", T."version_date_updated",
  T."version_user_created", T."version_user_updated", T."version_ref_author"
from (<source>) as T
order by T."id" asc
limit 100
```

```json
[
	{ "id": 1, "title": "Live title" },
	{ "id": 1, "title": "Draft title" },
	{ "id": 2, "title": "Only live" }
]
```

The same `id` shows up once per version. `*` (or `directus_version`) adds the version id to tell them apart, `null` for
live items that have no published version. Request `directus_version.*` (or single keys) for the version system fields:

```json
{
	"id": 1,
	"title": "Draft title",
	"directus_version": {
		"id": 3,
		"name": "Review",
		"type": "draft",
		"date_created": "…",
		"date_updated": "…",
		"user_created": "…",
		"user_updated": null
	}
}
```

### Filtering on version system fields

`?version=true&filter[directus_version][type][_eq]=draft&filter[directus_version][name][_contains]=review`

```sql
… from (<source>) as T
where T."version_type" = 'draft' and T."version_name" like '%review%'
```

### Filtering through an m2o relation

`?version=true&filter[author][name][_eq]=Jane`

Normal read: `left join "authors" … where "authors"."name" = 'Jane'`. Versioned read: also matches articles (or article
drafts) that point at a **version** of an author named Jane:

```sql
… from (<source>) as T
  left join "authors"                 as "a" on T."author" = "a"."id"
  left join "directus_shadow_authors" as "v" on T."version_ref_author" = "v"."version_id"
where (
  "a"."name" = 'Jane'
  or (T."author" is null and "v"."name" = 'Jane')
)
```

### Version system fields of a live related item

`?version=true&filter[author][directus_version][date_updated][_gt]=2026-01-01`

The live author is matched through its published shadow row, and a referenced author version through its own columns:

```sql
… from (<source>) as T
  left join "authors"                 as "a"  on T."author" = "a"."id"
  left join "directus_shadow_authors" as "ap" on "a"."id" = "ap"."id" and "ap"."version_type" = 'published'
  left join "directus_shadow_authors" as "v"  on T."version_ref_author" = "v"."version_id"
where (
  "ap"."version_date_updated" > '2026-01-01'
  or (T."author" is null and "v"."version_date_updated" > '2026-01-01')
)
```

### Nested m2o: live keys and version references

`?version=true&fields=id,author.name`, where the first query returns:

| id  | author | version_type | version_id | version_ref_author |
| --- | ------ | ------------ | ---------- | ------------------ |
| 1   | 2      | published    |            |                    |
| 1   | NULL   | draft        | 3          | 7                  |
| 4   | NULL   | draft        | 5          | 9                  |

The second query reads the authors those rows point at:

```sql
select … from (<authors source>) as "directus_union_authors"
where (
  ("directus_union_authors"."id" in (2) and "directus_union_authors"."version_type" = 'published')
  or "directus_union_authors"."version_id" in (7, 9)
)
```

Published shadow rows aren't part of the union, but live rows carry the `version_id` of their published version. Version
9 is the published version of author 2, so the third article resolves to the live author:

```json
[{ "author": { "name": "Live" } }, { "author": { "name": "Draft" } }, { "author": { "name": "Live" } }]
```

### Nested o2m on a version

`?version=true&fields=id,tags.label` on an article draft with `version_id = 3`:

```sql
select … from (<tags source>) as "directus_union_tags"
where "directus_union_tags"."version_ref_article" in (3)
order by "directus_union_tags"."id" asc
limit 25000
```

For a **live** tag, `version_ref_article` comes from `directus_link_tags`. For a tag **version**, it comes from
`directus_shadow_tags`. So the draft gets both the live tags linked to it and the tag drafts created for it.

### Permissions

A user can read `articles.id,title` and `directus_shadow_articles.id`, limited to their own versions
(`{ version_user_created: { _eq: 'user' } }`):

```sql
select
  (case when (T."version_type" = 'published')
          or (T."version_user_created" = 'user' and not T."version_type" = 'published')
        then T."id" end) as "id",
  (case when (T."version_type" = 'published')
        then T."title" end) as "title",            -- no access to title on the shadow table
  …
from (<source>) as T
where (T."version_type" = 'published')
   or (T."version_user_created" = 'user' and not T."version_type" = 'published')
```

Without any read permission on `directus_shadow_articles`, only the live items are read, as there are no cases for
version rows. Without read permissions on either, the request fails in `validateAst`, like any read without access.

### Counting

`?version=true&aggregate[count]=*&filter[directus_version][type][_eq]=draft`

```sql
select count(*) as "count" from (<source>) as T where T."version_type" = 'draft'
```

With an o2m filter (`filter[tags][_some][label][_eq]=news`), the join can duplicate rows, so the count is deduplicated
by row identity:

```sql
count(distinct case when T."version_id" is not null then T."version_id" end)
  + count(distinct case when T."version_id" is null then T."id" end) as "count"
```

## Files

| File                                                    | Responsibility                                                                                              |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| [schema.ts](./schema.ts)                                | `createCollectionVersioning`, `getUnionSchema`, `getRowIdentity`, published-version relation                |
| [query.ts](./query.ts)                                  | Splitting queries and fields, annotating AST nodes                                                          |
| [filter.ts](./filter.ts)                                | Rewriting filters for the union collection, in-memory matching of published system fields                   |
| [fields.ts](./fields.ts)                                | Mapping `directus_version.<key>` ↔ `version_<key>`, related collection of a field path                     |
| [source.ts](./source.ts)                                | The `UNION ALL` subquery of a union collection                                                              |
| [run.ts](./run.ts)                                      | Rewriting a level in `runAst`, scoping/merging nested nodes, formatting rows                                |
| `database/run-ast/*`                                    | Generic read code with small versioning hooks: `source`, row identity, published-version join, search       |
| `add-join.ts`, `filter/index.ts`, `helpers/fn/types.ts` | Limit o2m joins, `_some` / `_none` and `count(o2m)` on union collections to live rows (`isUnionCollection`) |
| `permissions/modules/validate-ast/*`                    | Shadow table access checks and per-row-type cases                                                           |

The behaviour is covered end to end, with SQL snapshots, in [read.test.ts](./read.test.ts).
