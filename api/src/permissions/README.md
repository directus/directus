# Permissions

Who can do what, and how the rows that grant it combine. Covers `permissions/` and the services that call it. How the
read path enforces rules in SQL (cases and `guardedBy`) is in [`database/README.md`](../database/README.md#rules).

## Model

```
user ─────────────┐
role ─────────────┤
parent roles ─────┼──▶ directus_access ──▶ directus_policies ──▶ directus_permissions
(no role or user) ┘                         admin/app/ip/tfa      one row per collection × action
```

| Table                  | Holds                                                                                          |
| ---------------------- | ---------------------------------------------------------------------------------------------- |
| `directus_roles`       | a role and its `parent`. A user has one role and inherits every role above it                  |
| `directus_access`      | links a policy to a role, to a user, or, with both `null`, to the public                       |
| `directus_policies`    | `admin_access`, `app_access`, `ip_access`, `enforce_tfa`                                       |
| `directus_permissions` | one row per policy, collection and action: `permissions`, `validation`, `presets` and `fields` |

Permission rows belong to policies, not to roles or users. One policy can be attached to many roles and users.

| Property      | Meaning                                                        | When empty |
| ------------- | -------------------------------------------------------------- | ---------- |
| `action`      | `create`, `read`, `update` or `delete`                         |            |
| `permissions` | a filter on the items the action may touch                     | every item |
| `validation`  | a filter the payload must match, on `create` and `update`      | no check   |
| `presets`     | default values put under the payload, on `create` and `update` | none       |
| `fields`      | the fields the action may use, `*` for all                     | no fields  |

A row grants its action on its collection. A collection with no row for an action has no access for it.

## Who gets which policies

`utils/get-accountability-for-token.ts` builds the request's `Accountability`: `user` and `role` from the JWT, or for a
static token from the user it belongs to, `ip` from the request, and `roles` from `fetchRolesTree`, which is the role
and every role above it, root first.

`fetchPolicies` returns the policies that apply: those of each role in `roles`, root first, then the user's own. A user
without a role gets the public policies as well as their own. A policy with `ip_access` only applies when the request IP
is in one of its networks, and not at all when the IP is unknown. `fetchGlobalAccess` still counts its `admin_access`
and `app_access` in that case.

| Access     | Granted by                     | Effect                                                                                                            |
| ---------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| System     | a `null` accountability        | no checks                                                                                                         |
| Admin      | any policy with `admin_access` | no permission checks, and no other policy can narrow it. `fetchRules` returns `null`. Field validation still runs |
| App        | any policy with `app_access`   | adds `appAccessMinimalPermissions` from `@directus/system-data`, as rows with no policy                           |
| Collection | permission rows                | per collection and action, below                                                                                  |

`isAdmin` (`utils/is-admin.ts`) is true for both system and admin.

## Combining rules

There are no deny rules: apart from validation, no row can take away what another row grants. To remove access, remove
or narrow the rows that grant it.

| Property                     | Combined                                      | Adding a policy                              |
| ---------------------------- | --------------------------------------------- | -------------------------------------------- |
| `admin_access`, `app_access` | OR                                            | widens                                       |
| a row for collection, action | any one is enough                             | widens                                       |
| `permissions`                | OR: an item is in scope when any rule matches | widens. A `{}` rule puts every item in scope |
| `fields`                     | union, per item                               | widens                                       |
| `presets`                    | merged in policy order, later wins            | can change defaults                          |
| `validation`                 | AND                                           | **narrows**                                  |

### Fields are allowed per item

A field is allowed on an item only when a row that grants the field also has a rule that matches the item. Two policies
read `articles`:

| Policy | `permissions`                          | `fields`      |
| ------ | -------------------------------------- | ------------- |
| A      | `{}`                                   | `id`, `title` |
| B      | `{ "status": { "_eq": "published" } }` | `*`           |

```
GET /items/articles?fields=id,title,body
```

```jsonc
[
	{ "id": 1, "title": "Draft", "body": null }, // only A matches, and A doesn't grant body
	{ "id": 2, "title": "Live", "body": "…" }, // B matches and grants every field
]
```

A's `{}` makes every article readable. Requesting a field that no row grants throws a 403.

Updates work the same way, and each field can come from a different row. With A granting `title` where `author` is
`$CURRENT_USER`, and B granting `status` where `status` is `draft`:

| Payload           | Item                 | Result                              |
| ----------------- | -------------------- | ----------------------------------- |
| `title`           | your article         | allowed: A matches and grants it    |
| `title`           | someone else's draft | 403: B matches but doesn't grant it |
| `status`          | someone else's draft | allowed: B matches and grants it    |
| `title`, `status` | your draft           | allowed: A grants one, B the other  |

### Validation is AND

`processPayload` checks the payload, with presets applied, against every row's `validation` at once, along with each
field's own validation and the required and non-null checks. A policy's validation therefore limits writes that other
policies allow:

| Policy | `validation`                   |
| ------ | ------------------------------ |
| A      | `{ "price": { "_gt": 0 } }`    |
| B      | `{ "price": { "_lte": 100 } }` |

A payload with `"price": 500` fails, though A alone would allow it.

### Presets: later wins

`processPayload` merges presets in policy order: parent role, child role, user, then the app minimal permissions. The
payload goes on top, so a value in the request always wins. For a user without a role, the public and user policies have
no role to sort by, so they keep the order the database returns them in.

## Dynamic variables

A rule, a validation or a preset can use:

| Variable            | Resolves to                                                          |
| ------------------- | -------------------------------------------------------------------- |
| `$CURRENT_USER`     | the user's id, or a field of the user: `$CURRENT_USER.department.id` |
| `$CURRENT_ROLE`     | the role's id, or a field of the role                                |
| `$CURRENT_ROLES`    | the ids of `roles`, or a field of each                               |
| `$CURRENT_POLICIES` | the ids of the policies, or a field of each                          |
| `$NOW`              | the current time, with an optional offset: `$NOW(-7 days)`           |

`fetchPermissions` reads the raw rows, collects the fields each variable needs
(`extractRequiredDynamicVariableContext`), fetches them in one read per variable (`fetchDynamicVariableData`) and
replaces them (`processPermissions`).
