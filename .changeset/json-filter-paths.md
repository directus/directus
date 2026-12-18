---
'@directus/api': patch
---

Fixed `_json` filters ignoring all but the first operator of a path, like `{ "a": { "_gt": 1, "_lt": 5 } }`, which now checks both, and silently skipping operators that can't be used inside `_json`, which are now refused
