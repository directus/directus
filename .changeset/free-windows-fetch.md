---
'@directus/sdk': minor
---

Fixed read types for `conceal` and `encrypt` fields to the API response `'**********' | null`, and removed `license_key` and `license_token` from write types

::: notice

Property access on `credentials` and `auth_data` no longer compiles, and masked fields on core types such as `DirectusSettings` are no longer assignable to `string`.

:::
