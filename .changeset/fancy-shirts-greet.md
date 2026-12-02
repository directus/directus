---
'@directus/api': patch
---

Changed `RevisionsService.revert` to only update fields that differ from the current item, skip concealed, hashed and encrypted fields, and require read permissions for the item to be reverted
