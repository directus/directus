---
'@directus/types': major
'@directus/utils': minor
'@directus/api': major
---

- Added reading of versioned items from shadow tables, with `version=true` including all versions of versioned collections in item queries
- Added reading versions with permissions on only the shadow table, which leaves out the live items and returns fields only the shadow table grants as `null` on live items
- Added support for passing an array of filters to `mergeFilters`
- Changed the `version` query parameter from a version key to a boolean, and removed the `versionRaw` query parameter and the `key` query option
- Removed the GraphQL `<collection>_by_version` queries and changed the GraphQL `version` argument from `String` to `Boolean`
- Reserved the field names `version_id`, `version_name`, `version_type`, `version_date_created`, `version_date_updated`, `version_user_created`, `version_user_updated` and any field name starting with `version_ref_` in all collections

**Migration**:

- Replace `?version=<key>` and `?version=<key>&versionRaw=true` with `?version=true`, which returns the live items together with all their versions. Read a specific version by filtering on its version fields instead. A `version` value that isn't a boolean now returns a `400` error.
- Replace GraphQL `<collection>_by_version(version: "<key>")` queries with `<collection>(version: true)`.
- Rename any existing field that uses one of the reserved names before upgrading. Creating or updating such a field now fails with an `InvalidPayloadError`, which also makes applying a schema snapshot that contains one fail.
