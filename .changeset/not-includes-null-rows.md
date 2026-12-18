---
'@directus/api': major
---

Changed negated filter operators to also return items where the field is empty (`NULL`)

`_neq`, `_nin`, `_nbetween`, `_ncontains`, `_nstarts_with`, `_nends_with`, `_nintersects`, `_nintersects_bbox` and their case insensitive variants now return every item that the operator without the `n` doesn't return, including items where the field is `NULL`. For example, `{ "title": { "_neq": "A" } }` now also returns articles without a title. The same applies to a path inside a `_json` filter that an item doesn't have.

`_none` after an m2o or a2o field now also matches items where that field is empty, so `{ "author": { "$FOLLOW(articles, author)": { "_none": { … } } } }` returns articles without an author.

`_nnull` and `_nempty` are unchanged.

**Migration**: To keep excluding items where the field is empty, add `_nnull`: `{ "title": { "_neq": "A", "_nnull": true } }`.
