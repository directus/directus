---
'@directus/api': major
'@directus/app': major
'@directus/sdk': major
'@directus/types': major
'@directus/system-data': major
'@directus/constants': major
---

Removed the deprecated shares feature across the stack. This includes the `/shares` endpoints, the `SharesService`, the
`share` permission action, the `directus_shares` system collection, the shares sidebar and `/admin/shared/:id` page in
the App, and the share commands and schema types in the SDK.

::: notice

- A migration drops the `directus_shares` table and the `share` column on `directus_sessions`. Existing share links,
  share sessions, and permissions using the `share` action are deleted
- The SDK no longer exports `createShare(s)`, `readShare(s)`, `updateShare(s)`, `updateSharesBatch`, `deleteShare(s)`,
  `authenticateShare`, `inviteShare`, `readShareInfo` or the `DirectusShare` type
- `GET /permissions/me/:collection/:pk` no longer returns a `share` key, and `GET /permissions/me` no longer includes a
  `share` action per collection
- The `share` property was removed from the `Accountability` type and the `SharesService` from the extension services
- The globally registered `SharedView` App component was removed

:::
