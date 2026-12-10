---
'@directus/api': patch
---

Improved read performance for permissions that use `$CURRENT_USER`, `$CURRENT_ROLE`, `$CURRENT_ROLES` or `$CURRENT_POLICIES` fields by loading that data once per request instead of on every permission check
