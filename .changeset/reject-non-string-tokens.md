---
'@directus/api': patch
---

Rejected non-string `refresh_token` and `access_token` values before they reach a session or static token lookup.