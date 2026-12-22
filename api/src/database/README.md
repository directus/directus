# Read path

How an item read turns a query into rows, across `build-ast/`, `plan-read/`, `render-read/` and `execute-read/`.

## Pipeline

| Stage   | Entry point                       | Turns                          | Into                  |
| ------- | --------------------------------- | ------------------------------ | --------------------- |
| Build   | `build-ast/build-ast.ts`          | query, schema and read rules   | an `ASTNode` tree     |
| Plan    | `plan-read/plan-read.ts`          | an `ASTNode`                   | a `ReadPlan` of steps |
| Render  | `render-read/render-statement.ts` | one `ReadStatement` and params | a Knex query builder  |
| Execute | `execute-read/execute-plan.ts`    | a `ReadPlan`                   | the response rows     |

Each stage only reads the output of the one before it:

- **Build** does every check. Later stages trust the node.
- **Plan** decides the SQL as plain data, without Knex or the database.
- **Render** turns a statement into Knex calls, with `getHelpers` for dialect differences.
- **Execute** runs the statements, fetches nested rows for their parents and assembles the response.

`ItemsService.readByQuery` runs the whole pipeline:

```ts
const rules = await fetchRules({ accountability, action: 'read' }, { knex, schema });
const ast = buildAst({ collection, query }, { schema, rules });
const plan = planRead(ast);
const items = await executePlan(plan, { knex, schema, accountability, stripNonRequested: true });
```

## Examples

Each is a request against the test schema in `test-utils/build-ast.ts` and the AST it builds, trimmed to the properties
that make its point. A `field` stands for the field's `FieldOverview`, shown by name.

### Fields

Requested fields become columns, and keys in the item. As an admin:

```
GET /items/articles
  ?fields=id,headline,year(published_on),json(data, a),count(comments)
  &alias[headline]=title
  &filter[status][_eq]=published
  &sort=-published_on
  &limit=10
```

```jsonc
{
	"collection": "articles",
	"keyColumns": ["id"],
	"columns": [
		{ "fieldKey": "id", "field": "id", "as": "id" /* ... */ },
		// an alias: `field` is the field behind it
		{ "fieldKey": "headline", "field": "title", "as": "headline" /* ... */ },
		{
			"fieldKey": "year(published_on)",
			"field": "published_on",
			"fn": { "kind": "column", "name": "year" },
			"as": "published_on_year", // the key with its function applied
			// ...
		},
		{
			"fieldKey": "json(data, a)",
			"field": "data",
			"fn": { "kind": "json", "path": ".a" },
			"as": "data_a_json",
			// ...
		},
		{
			"fieldKey": "count(comments)",
			"field": "comments", // the o2m alias field
			"fn": {
				"kind": "relationalCount",
				"hop": {
					"type": "o2m",
					"from": "articles",
					"to": "comments",
					"fromKey": "id",
					"toKey": "article",
					"cases": [], // the counted collection's cases
					// ...
				},
			},
			"as": "comments_count",
			// ...
		},
	],
	// each field resolved to a path
	"query": {
		"filter": [
			{
				"kind": "conditional",
				"path": { "parts": ["status"], "field": "status" /* ... */ },
				"operator": "_eq",
				"value": "published",
			},
		],
		"sort": [
			{
				"raw": "published_on",
				"order": "desc",
				"path": { "parts": ["published_on"], "field": "published_on" /* ... */ },
			},
		],
		"limit": 10,
		// ...
	},
	"cases": [], // none for an admin
	"outputPaths": [["id"], ["headline"], ["published_on_year"], ["data_a_json"], ["comments_count"]],
	"aliasMap": { "headline": "title", "data_a_json": "json(data, a)" },
	// ...
}
```

### Relations

Relational fields nest nodes, linked by keys the query didn't request. As an admin:

```
GET /items/articles
  ?fields=author.name,comments.text,item:pages.title
  &filter[author][name][_eq]=ada
  &deep[comments][_limit]=3
```

```jsonc
{
	"collection": "articles",
	"columns": [
		// injected: a key the merge needs but the query didn't request, here the m2o key
		{ "fieldKey": "author" /* ... */ },
		{ "fieldKey": "item" /* ... */ }, // injected: the a2o key
		{ "fieldKey": "collection" /* ... */ }, // injected: the a2o collection field
		{ "fieldKey": "id" /* ... */ }, // injected: the primary key
	],
	"relations": [
		{
			"fieldKey": "author",
			"foreignKey": "author",
			"nodes": {
				"users": {
					"collection": "users",
					"columns": [{ "fieldKey": "name" /* ... */ }, { "fieldKey": "id" /* ... */ }],
					"query": {
						"limit": 100, // QUERY_LIMIT_DEFAULT
						// ...
					},
					// ...
				},
			},
			"type": "m2o",
			// ...
		},
		{
			"fieldKey": "comments",
			"foreignKey": "article",
			"nodes": {
				"comments": {
					"collection": "comments",
					"columns": [
						{ "fieldKey": "text" /* ... */ },
						{ "fieldKey": "article" /* ... */ }, // injected: the o2m foreign key
						{ "fieldKey": "id" /* ... */ },
					],
					"query": {
						// the primary key by default
						"sort": [{ "raw": "id", "order": "asc", "path": { "parts": ["id"], "field": "id" /* ... */ } }],
						"limit": 3, // from deep, per article
						// ...
					},
					// ...
				},
			},
			"type": "o2m",
			// ...
		},
		{
			"fieldKey": "item",
			"foreignKey": "item",
			// one per allowed collection
			"nodes": {
				"pages": {
					"collection": "pages",
					"columns": [{ "fieldKey": "title" /* ... */ }, { "fieldKey": "id" /* ... */ }],
					// ...
				},
				// `item:pages` picks no fields here, so only its key
				"headings": {
					"collection": "headings",
					"columns": [{ "fieldKey": "id" /* ... */ }],
					// ...
				},
			},
			"type": "a2o",
			"collectionField": "collection",
			// ...
		},
	],
	"query": {
		"filter": [
			{
				"kind": "conditional",
				"path": {
					"parts": ["author", "name"],
					// each hop becomes a join
					"hops": [{ "type": "m2o", "from": "articles", "to": "users", "fromKey": "author", "toKey": "id" /* ... */ }],
					"field": "name",
					// ...
				},
				"operator": "_eq",
				"value": "ada",
			},
		],
		// ...
	},
	"outputPaths": [["author"], ["comments"], ["item"]], // the injected keys are dropped from the response
	// ...
}
```

### Rules

Read rules become cases, and `guardedBy` hides values on rows their cases don't match. As a user who can read every
article's `id`, every field of a published article, and `users` in full:

```
GET /items/articles?fields=id,title,author.name
```

```jsonc
{
	"collection": "articles",
	"columns": [
		{ "fieldKey": "id", "guardedBy": [] /* ... */ }, // unguarded: case 0 grants it on every article
		// `guardedBy` lists the cases a value needs, so `title` is only returned on published articles
		{ "fieldKey": "title", "guardedBy": [1] /* ... */ },
		{ "fieldKey": "author", "guardedBy": [] /* ... */ }, // injected keys are never guarded
	],
	"relations": [
		{
			"fieldKey": "author",
			"nodes": {
				"users": {
					"collection": "users",
					"columns": [
						{ "fieldKey": "name", "guardedBy": [] /* ... */ },
						{ "fieldKey": "id", "guardedBy": [] /* ... */ },
					],
					"cases": [{ "rule": {} /* ... */ }], // full access
					// ...
				},
			},
			"guardedBy": [1], // the author only on published articles
			"type": "m2o",
			// ...
		},
	],
	"cases": [
		{ "rule": {} /* ... */ }, // no filter: every article is readable, but it only grants `id`
		{ "rule": { "status": { "_eq": "published" } } /* ... */ }, // grants every field on published articles
	],
	// ...
}
```

## Build

`buildAst` returns the root `ASTNode`: one collection's read, with nested nodes under its relations.

- **Columns and output paths.** `columns` is what the SQL selects, including the keys the merge needs. `outputPaths` is
  what the response keeps; the rest is stripped.
- **Cases and `guardedBy`.** `cases` are the node's read rules, OR'd into the WHERE. A field's `guardedBy` lists the
  cases that grant it, and its value is only returned where one matches (`CASE WHEN … THEN <column> END`). A relation's
  rows come from a separate query, so a guarded relation selects an access flag instead (`CASE WHEN … THEN 1 END`), and
  is `null` on rows where the flag isn't set.
- **Paths.** `resolvePath` resolves each filter, sort, group and aggregate path hop by hop, giving the plan its joins. A
  `user` path (from the request) checks every part; a `system` path (from a rule) skips the checks.
- **Aggregate and group queries.** They read the node's own fields only, an m2o by its key: nested paths and o2m aliases
  (e.g. `author.name`, `comments`) can't be aggregated or grouped by. Their rows hold only the group fields and the
  aggregates.

Two smaller builders serve other callers:

| Builder          | Caller                    | Builds                                      |
| ---------------- | ------------------------- | ------------------------------------------- |
| `buildFlagsNode` | `validateItemAccess`      | a root node that reads each field as a flag |
| `buildCountNode` | `MetaService.filterCount` | a root node for a filtered count            |

`ExportService` also calls `buildAst`, for its CSV headings.

## Plan

`planRead(node, options?)` returns `{ root: ReadStep }`: a node with its `ReadStatement` and a nested step per related
node. `flagsOnly` and `count` plan only the root statement.

- **Joins.** Each statement joins a path once. Aliases are deterministic hashes (`generate-alias.ts`).
- **Parent keys.** A nested statement filters its link column (an o2m's foreign key, otherwise its key column) by a
  `keys` slot that execute fills with the parent keys.
- **Inner/wrapper form.** A filter or sort through an o2m or o2a repeats rows, so an inner query selects the distinct,
  paginated row keys and sort columns, and a wrapper joins them back for the columns.
- **o2m per-parent window.** An o2m node's limit, offset and page apply per parent, through `ROW_NUMBER()` partitioned
  by parent (`perParent`).

## Render

`renderStatement(statement, params, { knex, schema })` builds the Knex query without running it. `params.keys` fills the
key slots and `params.pagination` overrides pagination for o2m batches.

## Execute

`executePlan(plan, context)` works from the root down:

1. Fetch the step's rows and process their values (`PayloadService.processValues`).
2. Collect each nested step's parent keys (`linkParents`).
3. Split the keys to fit the binding cap (`getMaxBindings`).
4. Run the nested step. o2m steps run in batches of `RELATIONAL_BATCH_SIZE`; m2o and a2o run once per key list.
5. `mergeRows` puts the nested rows under their parents.
6. Once every merge is done, `hideRelations` nulls each m2o and a2o whose flag is off and drops the flags.
7. `stripRows` drops the injected columns.
