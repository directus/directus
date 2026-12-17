# Read path

How an item read turns a query into rows, across `build-ast/`, `plan-read/`, `render-read/` and `execute-read/`. The
rest of `database/` isn't covered.

## Pipeline

```
query ──▶ fetchRules ──▶ buildAst ──▶ planRead ──▶ renderStatement ──▶ executePlan ──▶ rows
           Rules         ASTNode        ReadPlan      Knex builder        Item[]
```

| Stage   | Entry point                       | Turns                          | Into                  |
| ------- | --------------------------------- | ------------------------------ | --------------------- |
| Build   | `build-ast/build-ast.ts`          | query, schema and read rules   | an `ASTNode` tree     |
| Plan    | `plan-read/plan-read.ts`          | an `ASTNode`                   | a `ReadPlan` of steps |
| Render  | `render-read/render-statement.ts` | one `ReadStatement` and params | a Knex query builder  |
| Execute | `execute-read/execute-plan.ts`    | a `ReadPlan`                   | the response rows     |

Each stage only reads the output of the one before it:

- **Build** does every check: missing or forbidden fields and collections, invalid functions and rules that don't
  resolve all throw here. Later stages trust the node.
- **Plan** decides the SQL as plain data, without Knex or the database.
- **Render** turns a statement into Knex calls, with `getHelpers` for dialect differences. It decides nothing itself.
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
that make its point. `...` marks properties left out as irrelevant. A `field` stands for the field's `FieldOverview`,
shown by name.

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
	"keyColumns": ["id"], // the columns that identify a row
	// what the SQL selects
	"columns": [
		// `fieldKey` is the requested key, `field` the field read and `as` the SQL alias
		{ "fieldKey": "id", "field": "id", "as": "id" /* ... */ },
		// an alias: `field` is the field behind it
		{ "fieldKey": "headline", "field": "title", "as": "headline" /* ... */ },
		{
			"fieldKey": "year(published_on)",
			"field": "published_on",
			"fn": { "kind": "column", "name": "year" }, // a column function
			"as": "published_on_year", // the key with its function applied
			// ...
		},
		{
			"fieldKey": "json(data, a)",
			"field": "data",
			"fn": { "kind": "json", "path": ".a" }, // a path into the json value
			"as": "data_a_json",
			// ...
		},
		{
			"fieldKey": "count(comments)",
			"field": "comments", // the o2m alias field
			// a count of related rows
			"fn": {
				"kind": "relationalCount",
				// the relation it counts through
				"hop": { "type": "o2m", "from": "articles", "to": "comments", "fromKey": "id", "toKey": "article" /* ... */ },
				"cases": [], // the counted collection's cases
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
	// where each value lands in the item, in requested order
	"outputPaths": [["id"], ["headline"], ["published_on_year"], ["data_a_json"], ["comments_count"]],
	"aliasMap": { "headline": "title", "data_a_json": "json(data, a)" }, // what each alias stands for, for PayloadService
	// ...
}
```

**Plan:** TBD.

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
		{ "fieldKey": "author", "injected": true /* ... */ },
		{ "fieldKey": "item", "injected": true /* ... */ }, // injected: the a2o key
		{ "fieldKey": "collection", "injected": true /* ... */ }, // injected: the a2o collection field
		{ "fieldKey": "id", "injected": true /* ... */ }, // injected: the primary key
	],
	// one per relational field
	"relations": [
		{
			"fieldKey": "author",
			"foreignKey": "author", // on the parent for an m2o
			// the related node per collection
			"nodes": {
				"users": {
					"collection": "users",
					"columns": [{ "fieldKey": "name" /* ... */ }, { "fieldKey": "id", "injected": true /* ... */ }],
					"query": {
						"limit": 100, // QUERY_LIMIT_DEFAULT
						// ...
					},
					// ...
				},
			},
			"type": "m2o", // the relation as seen from this node
			// ...
		},
		{
			"fieldKey": "comments",
			"foreignKey": "article", // on the child for an o2m
			"nodes": {
				"comments": {
					"collection": "comments",
					"columns": [
						{ "fieldKey": "text" /* ... */ },
						{ "fieldKey": "article", "injected": true /* ... */ }, // injected: the o2m foreign key
						{ "fieldKey": "id", "injected": true /* ... */ },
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
			// one per readable collection
			"nodes": {
				"pages": {
					"collection": "pages",
					"columns": [{ "fieldKey": "title" /* ... */ }, { "fieldKey": "id", "injected": true /* ... */ }],
					// ...
				},
				// `item:pages` picks no fields here, so only its key
				"headings": {
					"collection": "headings",
					"columns": [{ "fieldKey": "id", "injected": true /* ... */ }],
					// ...
				},
			},
			"type": "a2o",
			"collectionField": "collection", // the parent's column holding each item's related collection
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

**Plan:** TBD.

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
		{ "fieldKey": "author", "injected": true, "guardedBy": [] /* ... */ }, // injected keys are never guarded
	],
	"relations": [
		{
			"fieldKey": "author",
			"nodes": {
				"users": {
					"collection": "users",
					"columns": [
						{ "fieldKey": "name", "guardedBy": [] /* ... */ },
						{ "fieldKey": "id", "injected": true, "guardedBy": [] /* ... */ },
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
	// the distinct read rules, OR'd into the WHERE
	// a rule that doesn't resolve is an `error` case, which throws if the SQL needs it
	"cases": [
		{ "rule": {} /* ... */ }, // no filter: every article is readable, but it only grants `id`
		{ "rule": { "status": { "_eq": "published" } } /* ... */ }, // grants every field on published articles
	],
	// ...
}
```

**Plan:** TBD.

## Build

`buildAst` returns the root `ASTNode`: one collection's read, with nested nodes under its relations.

- **Columns and output paths.** `columns` is what the SQL selects, including the keys the merge needs: the primary key
  (unless the query aggregates or groups), each m2o and a2o foreign key, an a2o's collection field, and an o2m node's
  foreign key and sort field. `outputPaths` is what the response keeps; the rest is stripped unless `stripNonRequested`
  is false (GraphQL).
- **Cases and `guardedBy`.** `cases` are the node's distinct read rules, resolved as system filters and OR'd into the
  WHERE. Unless a rule with no filter grants it, a field's `guardedBy` lists the cases that grant it, and its value is
  only returned where one matches (`CASE WHEN … THEN <column> END`). A guarded relation selects a flag instead
  (`CASE WHEN … THEN 1 END`) and is only returned where it's set. Admins have no cases.
- **Paths.** `resolvePath` resolves each filter, sort, group and aggregate path hop by hop, so the plan gets its joins
  without the schema. A `user` path (from the request) checks every part, and its `count(o2m)` reads under the counted
  collection's cases. A `system` path (from a rule or system query) skips the checks, and its count reads every row.
- **System query.** `systemQuery` holds query parts from server code (e.g. folder scoping, the history timeframe, an
  access check's keys). Its filter is ANDed in unchecked, so it must never hold request values.

Two smaller builders serve other callers:

| Builder          | Caller                    | Builds                                      |
| ---------------- | ------------------------- | ------------------------------------------- |
| `buildFlagsNode` | `validateItemAccess`      | a root node that reads each field as a flag |
| `buildCountNode` | `MetaService.filterCount` | a root node for a filtered count            |

`ExportService` also calls `buildAst`, for its CSV headings (`outputPaths`, with each m2o expanded).

## Plan

`planRead(node, options?)` returns `{ root: ReadStep }`: a node with its `ReadStatement` and a nested step per related
node. `flagsOnly` and `count` plan only the root statement, for callers that render and run it themselves.

- **Joins.** Each statement joins a path once, under the alias of the first path to reach it. Aliases are deterministic
  hashes (`generate-alias.ts`), so a query always renders the same SQL.
- **Parent keys.** A nested statement filters its link column (an o2m's foreign key, otherwise its key column) by a
  `keys` slot that execute fills with the parent keys. A user `_in` on that column is merged into it.
- **Inner/wrapper form.** A filter or sort through an o2m or o2a repeats rows, so an inner query selects the distinct,
  paginated row keys and sort columns, and a wrapper joins them back for the columns. With guarded fields, the inner
  query also counts each column's matching cases per row, and the wrapper returns a column only where its count isn't 0.
- **o2m per-parent window.** An o2m node's limit, offset and page apply per parent, through `ROW_NUMBER()` partitioned
  by parent (`perParent`). Without a limit, for aggregates and for json or csv foreign keys, `mergeRows` slices in JS
  instead.

## Render

`renderStatement(statement, params, { knex, schema })` builds the Knex query without running it. `params.keys` fills the
key slots and `params.pagination` overrides pagination for o2m batches. Parts are added in a fixed order, since the SQL
text and its snapshots depend on it.

## Execute

`executePlan(plan, context)` works from the root down:

1. Fetch the step's rows. `PayloadService.processValues` handles aliases, aggregate results and value types.
2. Collect each nested step's parent keys (`linkParents`) before any merge replaces a foreign key with its row. Rows
   whose m2o or a2o flag is off are left out, so their related rows are never fetched.
3. Merge the keys into any user `_in` (`mergeUserKeys`) and split them to fit the binding cap (`getMaxBindings`, per
   statement or per `IN` list as `getMaxBindingsScope` says).
4. Run the nested step. o2m steps run in batches of `RELATIONAL_BATCH_SIZE`; m2o and a2o run once per key list.
5. `mergeRows` puts the nested rows under their parents.
6. After every merge, `hideRelations` nulls each m2o and a2o whose flag is off and drops the flags. Until then they keep
   their foreign key, which an o2m merge above may still read.
7. `stripRows` drops the injected columns.
