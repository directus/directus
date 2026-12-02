---
'@directus/api': patch
---

Stopped marking authenticated responses as publicly cacheable when the user has no role, and made logout revoke a
session even when it has no user to join against

`getCacheControlHeader` decided between `public` and `private` from `accountability.role` alone. A user can hold
policies attached directly through `directus_access` and still have `role === null`, so their permission-filtered
responses, including `/assets` derivatives of private files, were sent as `Cache-Control: public` and could be stored
by a shared cache (CDN, nginx, Varnish) and replayed to other callers. The check now uses `isUnauthenticated()`, so
only a fully anonymous request is marked `public`.

`AuthenticationService.logout` found the session through an inner join to `directus_users`, so a session with no
matching user was never deleted while the endpoint still answered `204`. The lookup is now a left join and the session
row is always removed; the provider hook and the activity record still run only when a user is present.
