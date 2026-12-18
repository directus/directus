---
'@directus/api': patch
'@directus/utils': patch
---

Fixed filters in request bodies and `deep._filter` skipping filter validation. Every query filter is now validated as it was written, before dynamic variables are replaced, and errors give their specific reason. Values that dynamic variables resolve to are no longer turned from `'true'`, `'false'` or `'null'` into booleans or null. Errors while fetching the data for dynamic variables are no longer reported as an invalid filter.
