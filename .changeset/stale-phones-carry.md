---
'@directus/api': patch
---

Fixed `*.*` reutrning 403 when an alias references a field without read access. The alias is now ignored, same as the equivalent with `*`
