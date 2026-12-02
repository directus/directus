---
'@directus/api': patch
---

Stopped marking authenticated responses as publicly cacheable when the user has no role, and made logout revoke a
session even when it has no user to join against