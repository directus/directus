---
'@directus/api': patch
---

Fixed filters on o2m fields and permission rules with an empty `_some`

- An operator written directly on an o2m field now reads as `_some` or `_none`: `_null: true` and `_empty: true` match items without related items, `_nnull` and `_nempty` items with at least one, and any other operator compares the related primary key, like `{ comments: { _in: [1, 2] } }`. The results stay the same, but these filters no longer join the related rows into the main query.
- A permission rule like `{ tags: { _some: {} } }` now only grants items that have related items; before, it granted every item.
- A function on a part of a filter path that isn't the last, like `count(tags).tag`, is now refused; before, it was read as `tags.tag`.
