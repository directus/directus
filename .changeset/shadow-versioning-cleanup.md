---
'@directus/utils': minor
'@directus/api': patch
---

- Added support for merging any number of filters with `mergeFilters` by passing them as an array, skipping `null` and `undefined` entries
- Added `isImplicitRelation` to check whether a field is an implicit `$FOLLOW(...)` reverse relation
- Refactored the field map and case injection of read permission checks to walk every level of the AST
