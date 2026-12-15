---
'@directus/api': patch
---

Fixed requested fields using the `field:collection` syntax on fields that aren't a2o relations being silently ignored,
they're now rejected
