---
'@directus/api': major
'@directus/app': patch
'@directus/utils': patch
---

Refused empty parts inside user filters: an empty `_and`/`_or`, an `_and`/`_or` holding `{}`, a field with `{}`, an empty `_some`/`_none`, and empty `_json` filters. A filter that is `{}` as a whole is still accepted as no filter. The app now removes empty groups before sending a filter, and `mergeFilters` no longer wraps `{}` in an `_and`/`_or`.

**Migration**: Remove empty groups from filters your clients send, for example `{ "_and": [] }` when there is nothing to filter on. Previously they were ignored, except that an `_or` holding `{}` matched every item.
