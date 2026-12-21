---
'@directus/app': major
---

Replaced the snackbar notifications with a toast built on Reka UI, removed the snackbar options from the notifications store and split dialogs from toasts.

**Migration**: In calls to `useNotificationsStore().add()`, replace `showReload` and `dismissAction`/`dismissText`/`dismissIcon` with `actions`, use `onClose` to run code when a toast closes, and remove `alwaysShowText`. Replace `add({ dialog: true })` with `addDialog()`, and use `removeDialog()` to remove a dialog. The store members `hide`, `previous` and `lastFour` were removed.
