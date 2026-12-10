---
'@directus/memory': patch
'@directus/api': patch
---

Improved permission lookup speed on multi-instance deployments using Redis by keeping a short-lived local copy of values read from Redis, which is dropped whenever a clear message could have been missed
