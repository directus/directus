---
'@directus/api': minor
'@directus/utils': minor
---

Added support for following an a2o field with `$FOLLOW(collection, field)` in filters, which now reads the collection field from the relation, so the third argument of `$FOLLOW(collection, field, collectionField)` is no longer needed. The three-argument form still works.
