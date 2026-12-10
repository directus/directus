---
'@directus/api': patch
---

Improved read performance for permissions that use `$CURRENT_USER`, `$CURRENT_ROLE`, `$CURRENT_ROLES` or `$CURRENT_POLICIES` fields by reusing that data across the permission checks of a single GET request (other than file downloads) for up to a second
