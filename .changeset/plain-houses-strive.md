---
'@directus/api': patch
---

Fixed the default sort falling back to an alias field, which has no column to sort by, when the sort field can't be read. It now falls back to the first readable non-alias field of the collection
