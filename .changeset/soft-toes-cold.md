---
'@directus/api': patch
---

Fixed the database size helpers measuring the database named in DB_DATABASE instead of the connected one, the whole Oracle instance instead of the Directus schema, and failing on CockroachDB 23.1 and later
