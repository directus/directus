---
'@directus/utils': major
'@directus/api': major
---

Aligned validation rules and in-memory filters with how filters read the database

- `_ncontains`, `_nicontains`, `_nstarts_with`, `_nistarts_with`, `_nends_with`, `_niends_with` and `_nbetween` now accept `null`, as a negated operator matches every value its positive form doesn't.
- `_empty` now also accepts `null` and `_nempty` now rejects it, since empty means `null` or `''`.
- `_null: false`, `_nnull: false`, `_empty: false` and `_nempty: false` now flip the operator; before, the `false` was ignored.
- Fixed `_nbetween`, which rejected every value.

**Migration**: A validation rule with `_nempty` now also rejects `null`. To keep allowing `null`, use `{ "_or": [{ "field": { "_null": true } }, { "field": { "_nempty": true } }] }`.
