---
'@directus/utils': minor
'@directus/api': patch
---

- Added `isImplicitRelation` to check whether a field is an implicit `$FOLLOW(...)` reverse relation
- Refactored the field map and case injection of read permission checks to walk every level of the AST
