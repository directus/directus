---
'@directus/api': major
---

Fixed item flow operations and revision revert bypassing system collection services, which could overwrite a user's password with the concealed placeholder on revert

::: notice

Item flow operations and revision reverts on system collections now apply the same validation as the API. For example, setting `tfa_secret`, `provider` or `external_identifier` on `directus_users` from a flow now throws an error

:::
