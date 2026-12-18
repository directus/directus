---
'@directus/api': major
---

Changed how filters through o2m fields match related items, following the filter rules of the query engine

- Conditions after an o2m field now read as `_some`. Conditions in one object, like `{ comments: { text: { _eq: 'a' }, likes: { _gt: 1 } } }`, still have to match the same related item. Conditions in separate objects of an `_and`, like `{ _and: [{ comments: { text: { _eq: 'a' } } }, { comments: { likes: { _gt: 1 } } }] }`, can now each match a different related item; before, they had to match the same one.
- `_and` and `_or` are no longer moved out past an o2m field, so `{ comments: { _or: [a, b] } }` reads as "a related item matches a or b".
- Filters through o2m fields no longer repeat the rows of the main query, so they no longer need a `DISTINCT` or a wrapping query.
- A permission rule whose parts hold no condition, such as `{ _and: [{ title: {} }] }`, now grants every item, like `{}`.

**Migration**: To require that one related item matches several conditions, put them in one object, or inside one `_some`: `{ comments: { _some: { _and: [a, b] } } }`.
