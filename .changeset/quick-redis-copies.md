---
'@directus/memory': patch
'@directus/api': patch
---

Improved permission lookup speed on multi-instance deployments using Redis by keeping a local copy of values read from Redis for up to one second, dropping all local copies whenever the connection that receives cache clears is lost
