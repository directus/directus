---
'@directus/api': patch
---

Fixed `*.*` returning a 403 when an alias references a field that can't be read or doesn't exist. The alias is now ignored, same as with `*`
