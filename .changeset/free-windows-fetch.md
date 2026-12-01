---
'@directus/sdk': minor
---

Fixed read types of `conceal` and `encrypt` fields to `'**********' | null` and removed `DirectusSettings.license_key` and `DirectusSettings.license_token` from write types

::: notice

Property access on `DirectusDeployment.credentials` and `DirectusUser.auth_data` no longer compiles, and masked fields on core types such as `DirectusSettings` are no longer assignable to `string`.

:::
