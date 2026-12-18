# Filter refactor plan

What has to change so that filters work exactly as described in [README.md](./README.md).

## Where things stand

| README rule                                           | Current behavior                                                                                    | Status                                                                               |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Implicit Eq (plain value)                             | `parseFilterRecursive` wraps it as `{ _eq: value }`                                                 | ✅ for plain fields; `{ tags: 3 }` becomes a conditional through a join, not `_some` |
| Implicit And (several keys in one object)             | `parseFilterRecursive` turns them into `_and`                                                       | ✅ but it runs at every level, before Implicit Some                                  |
| Logical operator movement                             | `shiftLogicalOperatorsUp` in `parse-filter.ts`                                                      | ⚠️ moves operators out past o2m fields that have no explicit `_some` (wrong order)   |
| `_some`/`_none` after an m2o, a2o or `$FOLLOW`        | refused unless at the top level (`resolveRelationalEntry`)                                          | ❌                                                                                   |
| Implicit Some                                         | an o2m inside a conditional path becomes a row-repeating join                                       | ❌                                                                                   |
| `$FOLLOW(coll, a2oField)` with 2 arguments            | treated as o2m; o2a needs a 3rd argument                                                            | ✅ (Phase 3 step 4)                                                                  |
| An empty m2o makes `_none` match                      | `key NOT IN (...)` on a NULL key → no match                                                         | ❌                                                                                   |
| `count(tags).tag` is invalid                          | `resolvePath` drops the function from non-last parts and follows `tags`                             | ❌ (looks like a silent bug)                                                         |
| Logical simplifications (flatten, unwrap, dedupe)     | none                                                                                                | ❌                                                                                   |
| Relational operator merging                           | none                                                                                                | ❌                                                                                   |
| User empty filters cause an error                     | kept as empty groups or skipped                                                                     | ❌                                                                                   |
| Permission `{}` cleanup                               | partly: `_or` holding `{}` is dropped in `planFilter`; `{}` in `_and` stays                         | ⚠️                                                                                   |
| `_not` + case-insensitive flag + smaller operator set | raw query operators pass through to `applyOperatorToRaw`                                            | ❌                                                                                   |
| `_not` includes NULL rows                             | `_neq`/`_nin`/… render as plain SQL negation, which drops NULLs                                     | ❌ (breaking)                                                                        |
| `_json` as a path, `_regex`/`_submitted` refused      | `_json` is an operator rendered by `applyJsonOperator`; the `json()` function is refused in filters | ❌                                                                                   |
| Dynamic variables, functions, `_and`/`_or`            | in place                                                                                            | ✅                                                                                   |

## Filter functions today

The functions a change can touch, by pipeline stage.

**Parse and normalize** (no schema)

- `parseFilter` (`packages/utils/shared/parse-filter.ts`) handles Implicit Eq, Implicit And, logical operator movement,
  dynamic variables and value coercion. API callers:
  - `utils/sanitize-query.ts`: query `filter` and `deep._filter`, through `sanitizeFilter` / `sanitizeDeep`
  - `permissions/utils/process-permissions.ts`: permission and validation rules
  - `permissions/modules/process-payload/process-payload.ts`: field validation
  - `operations/condition`: flow conditions
  - The app has its own wrapper.
- `sanitizeFilter` (`utils/sanitize-query.ts`) decodes JSON, charges the filter-size limits, fetches the data for
  `$CURRENT_*` variables, then calls `parseFilter` inside a `catch` that replaces every error with "Invalid filter
  object".
- `validateFilter` (`utils/validate-query.ts`) checks value shapes after `parseFilter` has run; `calculateFieldDepth`
  enforces the relational depth limit. It only runs through `validateQuery`, which the body-query paths
  (`updateByQuery`, `deleteByQuery`, the item flow operations, the AI tools) don't call, and `validateDeep` never checks
  `deep._filter`.

**Resolve** (`build-ast`, schema and permissions)

- `resolveFilter`, called from `resolve-query.ts`, `build-count-node.ts`, `build-flags-node.ts` and `resolve-cases.ts`
- `resolvePath`, `validateOperator`, `parseFilterKey`, `parseFilterFunctionPath`
- `isImplicitRelation` / `getRelationInfo` for `$FOLLOW`

**Plan and render** (SQL)

- `planFilter`, `planCases`, `planWhen`, `withCases`, `planAllowedKeys` (`plan-read/lib/plan-where.ts`)
- `renderWhere` (`render-read/lib/render-where.ts`)
- `applyOperatorToRaw`, `applyJsonOperator`, `getOperation` (`render-read/lib/operator.ts`, `get-operation.ts`)

**In-memory evaluation** (JavaScript, through Joi)

- `generateJoi`, `validatePayload`, `filterItems`. Used for create and update validation, flow conditions, `users.ts`
  and the app minimum permissions.

**Other**

- GraphQL `filterReplaceM2A` / `filterReplaceM2ADeep`: m2a syntax → `item:collection`
- collab `filterToFields` (uses `deepMapFilter`)
- `filterHasNow`, `mergeFilters`, `getHistoryFilterQuery`

## Phase 0: Decide where each step lives

`parseFilter` has no schema, but Implicit Some and logical operator movement both need to know which fields are Many
Relations.

- **`parseFilter`** keeps the dynamic variables, value coercion, Implicit Eq and Implicit And, as the README says.
- **`shiftLogicalOperatorsUp` comes out of the build-ast input.** The callers that don't go through buildAst
  (`process-payload`, `operations/condition`, the validation rules in `process-permissions`) feed `validatePayload` /
  `generateJoi` and may rely on the shift. Keep the shift as a separate export for them, so their output doesn't change.
- **A new schema-aware `normalizeFilter(ctx, collection, filter, mode)`** in `build-ast/lib/`, called at the start of
  `resolveFilter`. It runs in this order:
  1. Implicit Some
  2. Logical operator movement
  3. Simplifications
  4. Relational merging
  5. Permission `{}` cleanup, or the empty-filter errors for user filters

  It returns a canonical `Filter`: one key per object, an explicit `_some`/`_none` on every Many Relation, and logical
  operators only at the top or directly under a `_some`/`_none`.

Status: the split is done (Phase 0b). The movement still runs in `sanitizeFilter` and, through the `parseFilter`
wrapper, for permission rules in `process-permissions`. It can only leave once `normalizeFilter` is wired into
`resolveFilter` (step 4 of the order below), since `resolveFilter` ignores `_and`/`_or` below a field.

## Phase 0b: Split parsing, validation and sanitizing into stages

Today `sanitizeFilter`, `parseFilter` and `validateFilter` each do a mix of jobs:

- `parseFilter` alone does six: dynamic variables, value coercion, `qs` array repair and GeoJSON parsing, Implicit Eq,
  Implicit And, logical operator movement.
- Validation happens in three places (`validateFilter`, the `catch` in `sanitizeFilter`, `resolveFilter`) and is skipped
  on some paths (body queries, `deep._filter`).
- `validateFilter` checks the filter after it has been rewritten, not what the user sent.

Split them into one function per stage, each named after its job:

| Stage                 | Function                                                   | Does                                                                                                                         | Where             |
| --------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| 1. Decode             | `decodeFilter(raw)`                                        | JSON string → object, `qs` array repair, GeoJSON strings, `"true"`/`"null"` → typed values. No meaning changes               | `@directus/utils` |
| 2. Validate           | `validateFilter(filter)`                                   | Value shapes (today's checks) plus the README's empty-filter errors, from one shared operator list. Throws a specific reason | `@directus/utils` |
| 3. Resolve variables  | `resolveDynamicVariables(filter, accountability, context)` | Replaces `$NOW` / `$CURRENT_*`. The async data fetching stays in the API as `fetchFilterContext()`                           | utils + API       |
| 4. Expand (no schema) | `expandImplicitOperators(filter)`                          | Implicit Eq and Implicit And only                                                                                            | `@directus/utils` |
| 5. Normalize (schema) | `normalizeFilter(ctx, …)` (Phase 1)                        | Implicit Some, movement, simplifications, merging, `{}` cleanup                                                              | `build-ast`       |
| 6. Resolve            | `resolveFilter`                                            | Schema and permissions, as today                                                                                             | `build-ast`       |

- **`sanitizeQuery` runs stages 1–4** for the query filter, every `deep._filter` and body queries, and lets the real
  errors through. `validateQuery` stops checking filters, so no path can skip the check.
- **Validation runs after decoding and before variables are replaced**, so it checks what the user wrote. A variable
  string counts as a valid value: `$CURRENT_ROLES` is a valid `_in` value before it becomes an array.
- **`parseFilter` stays as a thin wrapper** (stages 1, 3 and 4 plus the old logical operator movement) for the callers
  that don't go through buildAst: field validation, flow conditions, the app, `generateJoi`. Their behavior doesn't
  change, and the movement can leave the buildAst path as Phase 0 needs.
- **Permission rules** go through stages 1, 3 and 4 in `process-permissions`, but not stage 2: a rule may be `{}`, and
  the stricter user checks don't apply to rules.

Steps:

1. ✅ Split `parseFilter` into the stage functions and keep the wrapper. Pure refactor, covered by the existing tests.
   Coercion is its own stage (`coerceFilterValues`) and still runs after the variables in the wrapper, so values read
   from `$CURRENT_*` (e.g. a user field holding `'null'`) are still coerced.
2. ✅ Move the filter checks out of `validateQuery` into `sanitizeQuery`. This closes the body-query and deep gaps; it
   is a behavior change and needs a changeset. Validation needs coerced values (`_null: 'true'` from a query string), so
   coercion has to move before the variables in `sanitizeQuery`. That stops coercing variable values, which is a small
   behavior change (arguably a fix). `validateFilter` now lives in `api/src/utils/validate-filter.ts`, accepts a dynamic
   variable wherever a value is expected, and refuses a non-array `_and`/`_or`. `decodeFilter` and
   `resolveDynamicVariables` leave malformed values alone instead of throwing, since they now run before validation.
3. ✅ Remove the error-swallowing `catch` in `sanitizeFilter`. An invalid GeoJSON string is kept by `decodeFilter` and
   refused by `validateGeometry`; `{ field: null }` and an `_and`/`_or` holding a non-object are refused by
   `validateFilter`. Errors while fetching dynamic variable data now come through as they are.
4. ✅ Add the empty-filter errors to stage 2 (Phase 1 step 5, user mode). A top-level `{}` (also a deep `_filter: {}`)
   stays allowed as no filter. The app sends empty groups itself, so it was fixed along with it: the relation interfaces
   send no filter instead of `{ _and: [] }`, `mergeFilters` skips `{}` (or returns `{}` for `'or'`), and the axios
   request hook removes empty parts from `filter`, `deep` and body queries (`removeEmptyRequestFilters`), for saved
   bookmarks, presets and panels that still hold empty groups. SDK requests in the app don't go through that hook; none
   of them sends a user filter today.

## Phase 1: Normalization (`normalizeFilter`, pure and unit-testable)

1. **Implicit Some.** Walk the tree with the schema. At every o2m, o2a or `$FOLLOW` key whose child isn't
   `_some`/`_none`, wrap the whole child object in `_some`. If the value is a non-object or `{ _eq: x }`, rewrite it to
   `{ _some: { <pk>: { _eq: x } } }`. This has to run before any `_and` is moved, so that
   `{ tags: { tag: { _starts_with, _ends_with } } }` becomes a single `_some`.
2. **Logical operator movement.** Port `shiftLogicalOperatorsUp` / `wrapField`, but stop at `_some`/`_none`: only shift
   inside them, never out.
3. **Simplifications.**
   - Flatten `_and` in `_and` and `_or` in `_or`.
   - Unwrap single-branch groups.
   - Remove duplicate branches, compared with a stable hash (`object-hash` is already used in `resolve-cases.ts`).
   - Repeat until nothing changes, or do it bottom-up in one pass.
4. **Relational merging.**
   - `_or` of `_some` with the same full path → one `_some { _or }`.
   - `_and` of `_none` with the same full path → one `_none { _or }`.
   - Compare the whole prefix including `:scope`: `author.articles` is a different path from `articles`.
   - Run step 3 again afterwards.
5. **Empty filters.**
   - `user` mode: `_and: []`, `_or: []`, `{}` as a branch, a field with `{}`, and `_some: {}` throw `InvalidQueryError`
     in stage 2 (`validateFilter`, Phase 0b). `normalizeFilter` only asserts they can't reach it.
   - `system` mode: an `_or` holding `{}` becomes `{}`; a `{}` inside an `_and` is dropped; repeat upwards. The whole
     filter can end up as `{}` (no condition).
   - This replaces the `filters: [[]]` trick in `resolveFilter` and the `_or`-drop in `planFilter`.

## Phase 2: The `ResolvedFilter` shape

Status: done, with the SQL kept byte for byte. `mapOperator` and `toQueryOperator` live in `map-operator.ts`.
`planFilter` turns a `not` back into the negated query operator (`_neq`, `_none`, …), so `ReadWhere`, the render step
and every SQL test stayed the same. A `not` entry in `ReadWhere`, with its NULL handling, comes in Phase 4. `_regex` and
`_submitted` were already refused by `validateOperator`, so `mapOperator` only throws an internal error for an operator
that slipped past it.

Change `resolve-filter.ts`:

```ts
type ResolvedFilterEntry =
	| { kind: 'logical'; operator: '_and' | '_or'; filters: ResolvedFilter[] }
	| { kind: 'not'; filter: ResolvedFilterEntry }
	| { kind: 'conditional'; path; operator: PlanOperator; insensitive: boolean; value; guards }
	| { kind: 'relational'; path: ResolvedPath /* prefix hops + many hop */; filter; cases; guards };
```

- `PlanOperator` has the 14 operators from the README table.
- Add a `mapOperator(operator, value)` helper that applies the mapping rules:
  - an `n…` operator becomes the plain operator inside `not`
  - an `i…` operator sets `insensitive`
  - a boolean `_null`/`_empty` (`false` flips it)
  - `null` on `_eq`/`_neq` becomes `_null` or `not(_null)`
- `castValue` moves into `mapOperator`.
- `_none` becomes `not(relational)`. Relational entries lose their `operator`.
- `resolveFilter` asserts one key per object. This drops the "keep only the first key" logic and its TODO, and the "key
  with no condition counts as an empty group" special case.
- `_regex` and `_submitted` throw in read filters. Check whether `getFilterOperatorsForType` allows them for strings
  today.

## Phase 3: Paths (`resolvePath`)

1. ✅ Allow `_some`/`_none` after a prefix of m2o and a2o (scoped) hops. The relational entry has a `prefix` (its m2o
   and a2o hops) with `guards` for their link fields; the plan joins the prefix like a condition's path and matches the
   last joined table's key, wrapped in `CASE WHEN` where a link field is guarded. The subquery's alias is seeded with
   the table it hangs from, so the same relation reached from two tables gets two subqueries. Until Phase 4, `_none`
   doesn't match an item whose m2o is empty or unreadable (`NULL NOT IN (…)`).
2. ✅ For `usage: 'filter'`, refuse o2m/o2a hops inside a conditional path. Once normalization has run, reaching one is
   an internal error (`resolveCondition`). Decided: an operator written directly on a Many Relation field maps onto
   `_some`/`_none` in `normalizeFilter`: `_null`/`_empty` (and `_eq: null`) become `_none: {}`, `_nnull`/`_nempty`
   `_some: {}`, any other operator compares the related primary key inside `_some`. An empty `_some`/`_none` sub-filter
   now plans a subquery that asks for related items (before, it added no condition, also in permission rules). The
   repeated-rows wrapper for filters is removed; the wrapper is only planned for a sort through an o2m, so `firstRow` is
   gone.
3. ✅ Refuse a function on any part that isn't the last (`count(tags).tag`), with a test.
4. ✅ 2-argument `$FOLLOW(coll, field)`: look up the real relation in `ctx.schema.relations` (in `getRelationInfo` or
   `followImplicitRelation`). If it's an a2o, produce an o2a hop and take `collectionField` from
   `relation.meta.one_collection_field`. Done in `getRelationInfo`. The 3-argument form stays, since existing filters
   and `get-permissions-for-share` use it.
5. ✅ `_json`: resolve each JSON path as `fn: { kind: 'json', path }` on the field, with the inner operators mapped
   through `mapOperator` and inner `_and`/`_or` as logical entries. Store the return type (numeric or text) on the fn;
   today `applyJsonOperator` infers it from the value. Done: each path is a conditional entry on the field with
   `fn: { kind: 'json', path, returnType }`, and the keys of a `_json` object are ANDed. Inner operators outside
   `CONDITION_OPERATORS` (`_json`, `_some`, …) are refused. `applyJsonOperator` and `getOperation` are deleted;
   `mapOperator` no longer passes `_json` through. A guarded JSON field still ANDs its guards instead of reading through
   `CASE WHEN`, as before. The SQL is the same apart from parentheses.
6. Optional: `count(title)` as string length (marked "nice to add" in the README). This needs a new function in
   `getFunctionsForType('string')` and dialect helpers.

## Phase 4: Plan and render

✅ Done. `ReadWhereEntry` has a `not` entry (`filter` plus `nullable`, the expression tested for `IS NULL`, `null` when
it can't be `NULL`), rendered as `NOT (<filter>) OR <nullable> IS NULL`. `not(_null)` and `not(_empty)` stay `_nnull`
and `_nempty`. Relational entries lost `operator` (always `_some`, also dropped from the alias seed); `not(relational)`
tests the key for `NULL` only after an m2o/a2o prefix. Conditions without a value to compare (a GraphQL variable left
out, a `_between` without two values) are dropped in the plan, not in `applyOperatorToRaw`, which now only handles the
plan operators, their `i` variants, `_nnull` and `_nempty`. `insensitive` still renders through the `i` operators
(`LOWER()` on the column and the value). A guarded expression is `NULL` where the field can't be read, so `_neq` and
`_none` match those rows too; this doesn't reveal the value, as the row matches whatever it holds. Updated e2e
expectations: `field-types/primitive/operators.test.ts` (negated operators now include the blank row) and
`endpoints/query/json/filter.test.ts` (Epsilon has no `brand`/`level`).

1. **`plan-where.ts`**
   - Add a `not` `ReadWhereEntry`.
   - Relational entries: claim the prefix joins with `joinTables` (m2o/a2o left joins). `key` is the last prefix table's
     key, not always `scope.source.alias`. Guards on prefix fields follow `guardedPathExpr`.
   - The generated alias of the subquery must include the prefix.
   - Drop `operator` from the alias seed and the `_or`-with-`{}` special case.
2. **`render-where.ts`**
   - `not(conditional)` → `NOT (cond) OR expr IS NULL`, except for `_null`/`_empty`, which stay a plain `NOT`. A guarded
     `CASE WHEN` expression is NULL when unreadable, so `_neq` will also match rows whose field the user can't read.
     This needs a deliberate review.
   - `not(relational)` → `key NOT IN (sub) OR key IS NULL`. This gives the README behavior where an article without an
     author matches `_none`.
   - `insensitive` → `LOWER()` on both sides.
3. **`operator.ts`**: shrink `applyOperatorToRaw` to the plan operators. Delete `applyJsonOperator`, `getOperation` and
   the n/i variants. Their only callers are in `render-read`. `VALUELESS_OPERATORS` / `NULL_OPERATORS` special cases go
   away.

## Phase 5: In-memory evaluation

`generateJoi` / `validatePayload` / `filterItems` implement the filter semantics a second time, in JavaScript. Without
changes they disagree with SQL on:

- `_neq` / `_nin` and the other `n` operators matching NULL
- `_none` on an empty m2o
- Implicit Some grouping
- `_some` after an m2o

Permission validation rules go through `generateJoi`, so align these, or document the difference as an accepted gap.

✅ Done for the operators, in `generateJoi`, which `validatePayload` and both `filterItems` use: the negated string
operators and `_nbetween` accept `null`, `_empty`/`_nempty` treat `null` as empty, `false` flips the `_null`/`_empty`
family, and `_nbetween` no longer rejects every value. `_neq`, `_nin` and `_nieq` already accepted `null`.

Accepted gap: `generateJoi` checks a payload or an item, not the database, so it has no relations. A nested key reads
the nested object the payload or item carries, and `_some`/`_none`, Implicit Some and `_some` after an m2o don't apply.
Validation rules keep `shiftLogicalOperatorsUp`, as `generateJoi` reads a single key per level.

## Phase 6: Tests and release notes ✅

Done. The unit tests were added with each phase. The e2e tests in `tests/endpoints/query/filter/filter.test.ts` cover
negated operators with NULL, `_some`/`_none` after an m2o (including an item without one), the Tic/Tac/Toe case,
operators directly on an o2m field, a2o scope inside `_some` and validation of `deep._filter`. They pass on SQLite,
Postgres and MySQL, together with the `_json` and primitive operator e2e tests. `$FOLLOW` on an a2o is covered since
Phase 3 step 4.

- Unit tests for `normalizeFilter`: one test per README example, input → output exactly as written.
- `resolveFilter` tests for the new placements and refusals.
- `plan-read` snapshot updates.
- e2e tests for the semantic changes, against at least Postgres, MySQL and SQLite because of the NULL rendering:
  - `_neq` / `_nin` with NULL
  - `_none` with an empty m2o
  - the Tic/Tac/Toe case
  - a2o scope inside `_some`
  - `$FOLLOW` on an a2o
- Changesets. Breaking changes:
  - `_n*` operators now include NULL rows
  - `_none` matches items with an empty m2o
  - Implicit Some keeps conditions in one object on the same related item
  - empty user filters error
  - logical operators are no longer moved out past o2m fields
  - filters in body queries and `deep._filter` are now validated like `?filter=`
  - filter errors give their specific reason instead of "Invalid filter object"

## Order

1. ✅ Phase 0 decision and Phase 0b stage split.
2. ✅ Phase 1: write and test `normalizeFilter` (`normalize-filter.ts`), not wired in yet. No behavior change.
3. ✅ Phase 2: the new `ResolvedFilter` shape with `mapOperator`. No behavior change; independent of step 2.
4. ✅ Phase 3 step 1: relational entries with a prefix path (`_some` after m2o, a2o or `$FOLLOW`).
5. ✅ Wire `normalizeFilter` into `resolveFilter` and remove the logical operator movement from the build-ast input
   (`sanitizeFilter`, and permission rules in `process-permissions`; validation rules keep it for `generateJoi`). This
   finishes Phase 0 and is the first behavior change: Implicit Some grouping, and no operators moved out past o2m
   fields. Wiring it in before step 4 would break filters like `{ author: { articles: { title: … } } }`, which work
   today through a join.
   - `normalizeFilter` now runs `expandImplicitOperators` first, so it accepts any filter, and `resolveFieldEntry` reads
     a single key per object.
   - Each `ResolvedCase` holds the normalized rule, so a rule like `{ _and: [{ title: {} }] }` is seen as `{}`.
   - Filters can no longer join through an o2m, so the repeated-rows wrapper for filters (`multiRelationalFilter`,
     `firstRow: false` in `plan-statement.ts`) is unreachable. Remove it with Phase 3 step 2, which refuses o2m hops in
     conditional paths.
6. The rest of Phase 3, then Phase 4 (the NULL handling for `_not`), Phase 5, Phase 6.

Each step can be its own commit, with tests passing.

## Open questions

- Should logical operator movement move from `parseFilter` into build-ast (recommended)?
- ~~How should a top-level user `filter: {}` be handled?~~ Decided: as no filter. The README's "Empty filters" section
  could say so.
- ~~Does the 3-argument `$FOLLOW(coll, field, collectionField)` form stay, or is it deprecated?~~ It stays.
- Is it acceptable that `_not` matches rows whose field the user can't read (it doesn't reveal the value)?
- Should the in-memory evaluators change in the same release (Phase 5)?
- Should `validateFilter` live in `@directus/utils` so the app can show the same errors before sending a request?
- Does Phase 0b go in a separate PR ahead of the build-ast work? It stands on its own and touches many callers.
