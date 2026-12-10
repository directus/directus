---
'@directus/types': minor
'@directus/utils': minor
'@directus/api': minor
---

- Added reading of versioned items from shadow tables, with `version=true` including all versions of versioned collections in item queries
- Added reading versions with permissions on only the shadow table, which leaves out the live items and returns fields only the shadow table grants as `null` on live items
- Added support for passing an array of filters to `mergeFilters`
