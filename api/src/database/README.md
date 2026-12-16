# Read path

How an item read turns a query into rows. This covers `build-ast/`, `plan-read/`, `render-read/` and `execute-read/`;
the rest of `database/` (migrations, helpers, schema) isn't covered here.

## Pipeline

```
query ──▶ fetchRules ──▶ buildAst ──▶ planRead ──▶ renderStatement ──▶ executePlan ──▶ rows
           Rules        ResolvedNode    ReadPlan      Knex builder        Item[]
```

| Stage   | Entry point                       | Turns                          | Into                  |
| ------- | --------------------------------- | ------------------------------ | --------------------- |
| Build   | `build-ast/build-ast.ts`          | query, schema and read rules   | a `ResolvedNode` tree |
| Plan    | `plan-read/plan-read.ts`          | a `ResolvedNode`               | a `ReadPlan` of steps |
| Render  | `render-read/render-statement.ts` | one `ReadStatement` and params | a Knex query builder  |
| Execute | `execute-read/execute-plan.ts`    | a `ReadPlan`                   | the response rows     |

Each stage only reads the output of the one before it:

- **Build** does every check. Missing fields, forbidden fields and collections, invalid functions and rules that don't
  resolve all throw here. The later stages take the resolved node as valid.
- **Plan** decides the SQL and returns it as plain data. It doesn't touch Knex or the database.
- **Render** turns a statement into Knex calls, with dialect differences handled by `getHelpers`. It makes no decisions
  of its own.
- **Execute** runs the statements, fetches nested rows for their parents and assembles the response.

`ItemsService.readByQuery` runs the whole pipeline:

```ts
const rules = await fetchRules({ accountability, action: 'read' }, { knex, schema });
const node = buildAst({ collection, query }, { schema, rules });
const items = await executePlan(planRead(node), { knex, schema, accountability, stripNonRequested: true });
```

## Build

`buildAst` returns the root `ResolvedNode`. A node describes one collection: the columns it selects, its relations (each
holding the related nodes, one per collection for a2o), its resolved query and its cases.

- **Columns and output.** `columns` is what the SQL selects, including the keys the merge needs: the primary key
  (`keyColumns`), m2o and a2o foreign keys, and an o2m node's foreign key and sort field. `output` is what the response
  keeps. The difference is stripped at the end unless `stripNonRequested` is false, as for GraphQL.
- **Cases and `guardedBy`.** `cases` are the node's distinct read rules, each resolved as a system filter. They're OR'd
  into the node's WHERE, so a row is readable when any rule matches it. A field that not every rule grants carries
  `guardedBy`, the indexes of the cases that grant it, and its value is only returned on rows where one of them matches
  (`CASE WHEN … THEN <column> END`). `[]` means unguarded. Admins have no cases. A guarded relation selects an access
  flag instead (`CASE WHEN … THEN 1 END`), and its list or related item is only returned on rows where the flag is set.
- **Paths.** Filters, sorts, groups and aggregates name fields by path. `resolvePath` resolves each one hop by hop, so
  the plan gets the joins it needs without looking at the schema again. A `user` path, from the request, checks every
  part, and a `count(o2m)` in it reads under the counted collection's cases. A `system` path, from a permission rule or
  a system query, skips the checks, and a count in it reads every row.
- **System query.** The builders take a `systemQuery` for query parts written by server code, such as the folder
  scoping, the history timeframe or the keys of an item access check. Its filter is ANDed with the query's filter
  without permission checks, so its values must never come from the request.

Three smaller builders serve other callers:

| Builder          | Caller                         | Builds                                      |
| ---------------- | ------------------------------ | ------------------------------------------- |
| `buildFlagsNode` | `validateItemAccess`           | a root node that reads each field as a flag |
| `buildCountNode` | `MetaService.filterCount`      | a root node for a filtered count            |
| `buildFieldTree` | `ExportService` (CSV headings) | the field tree only, with no checks         |

## Plan

`planRead(node, options?)` returns `{ root: ReadStep }`. A step pairs a node with its `ReadStatement` and holds a nested
step per relation (one per readable collection for a2o). The `flagsOnly` and `count` options plan the root statement
alone, for callers that render and await it themselves.

- **Joins.** Each statement joins a path once, under the alias of the first path that reached it. Aliases are
  deterministic hashes (`generate-alias.ts`), so the same query always renders the same SQL.
- **Parent keys.** A nested statement filters its link column (an o2m's foreign key, otherwise the node's key column)
  with a `keys` entry, which execute fills with the parent rows' keys. A user `_in` on the same column is merged into
  it.
- **Inner/wrapper form.** A filter or sort through an o2m or o2a repeats rows. The inner query then selects the distinct
  row keys and sort columns, paginated, and the wrapper joins them back to select the columns. With guarded fields, the
  inner query groups by row key and counts the matching cases for each column, and the wrapper returns a column only
  where its count isn't 0.
- **o2m per-parent window.** An o2m node's limit, offset and page apply to each parent, not to the whole list. The plan
  does this in SQL with `ROW_NUMBER()` partitioned by parent (`perParent`). Without a limit, for aggregates and for json
  or csv foreign keys, `mergeRows` slices the rows in JS instead.

## Render

`renderStatement(statement, params, { knex, schema })` builds the Knex query without running it. `params.keys` fills the
key slots and `params.pagination` replaces the statement's pagination for o2m batches. Selects, joins and conditions are
added in a fixed order, since the SQL text (and its snapshots) depends on it.

## Execute

`executePlan(plan, context)` works from the root down:

1. Fetch the step's rows. `PayloadService.processValues` handles aliases, aggregate results and value types.
2. For each nested step, collect the parent keys (`linkParents`) before any merge replaces a foreign key with its
   related row. An m2o or a2o leaves out the rows whose access flag is off, so their related rows are never fetched.
3. Merge the keys into a user `_in` (`mergeUserKeys`) and split them into lists that fit the database's binding cap
   (`getMaxBindings`, with `getMaxBindingsScope` saying whether the cap is per statement or per `IN` list).
4. Run the nested step. o2m steps run in batches of `RELATIONAL_BATCH_SIZE`; m2o and a2o run once per key list.
5. `mergeRows` puts the nested rows under their parents.
6. Once every merge is done, `hideRelations` sets each m2o and a2o whose access flag is off to null and drops the flags.
   Until then those rows keep their foreign key, which an o2m merge above may still read.
7. `stripRows` drops the injected columns.

## Tests

The snapshot tests run a shared query corpus from `test-utils/build-ast.ts`. Each case runs as admin, as a non-admin
with rules on every collection and as a non-admin with item and field rules on the related collections.

| Test                                  | Records                                                           |
| ------------------------------------- | ----------------------------------------------------------------- |
| `render-read/read-sql.test.ts`        | the SQL on every supported client, nested statements included     |
| `render-read/flags-count-sql.test.ts` | the `validateItemAccess` and `filterCount` statements             |
| `execute-read/read-rows.test.ts`      | the response read from an in-memory SQLite database, or the error |

A refactor should leave the snapshots byte-identical. To update a snapshot, run `pnpm vitest run <test file> -u` from
`api/` and review the diff before keeping it.

## Ground rules

- Refactors keep API results identical. A known bug whose fix would change results is left as a `TODO` where the fix
  belongs.
- Knex builds the SQL. The plan stays plain data, and only render turns it into Knex calls.
