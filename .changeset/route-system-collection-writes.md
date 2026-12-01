---
'@directus/api': major
---

Fixed item flow operations and revision revert bypassing system collection services, which could overwrite a user's password with the concealed placeholder on revert, and fixed `FilesService.deleteMany` ignoring mutation options such as `emitEvents`. Revision reverts now only update fields that differ from the current item

::: notice

Item flow operations and revision reverts on system collections now go through the same services as the API, including their validation and side effects. Flows that read, create, update or delete system collection items may behave differently:

- Creating a `directus_notifications` item now also sends the notification email to the recipient
- Creating a `directus_comments` item now sends notifications for mentioned users. Creating, updating or deleting comments now requires a user, so it fails unless the operation runs with "From Trigger" permissions and the trigger has a user
- Deleting a `directus_files` item now also deletes the file and its generated thumbnails from storage
- Reading `directus_files` items now excludes unfinished uploads when resumable uploads are enabled
- Writes to `directus_users` now validate email format and uniqueness and the password policy, and reject setting `tfa_secret`, `provider` or `external_identifier`. Deactivating a user or changing their email or password now ends their sessions, and deleting the last admin user throws an error
- Deleting `directus_roles` items now also removes their access and presets and detaches their users and child roles
- Writes to `directus_flows` and `directus_operations` now reload the flows, and activating flows now counts against the license's flow limit
- Writes to `directus_settings` now reject `license_key` and `license_token`
- Writes to `directus_translations` now reject duplicate key and language combinations
- Writes to `directus_versions`, `directus_shares`, `directus_folders` and `directus_policies` now apply the same validation as the API
- Writes to `directus_permissions`, `directus_policies`, `directus_access`, `directus_roles` and `directus_shares` now clear the permissions cache, so changes take effect immediately

:::
