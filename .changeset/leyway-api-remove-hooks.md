---
"@leyway/api": patch
---

feat: remove the `hooks` operations (`hooks.list`, `hooks.get`, `hooks.scopes.list`) and the
`hooks.read` permission. Durable hooks are administered only from System scope now, with the
Backoffice `admin.hooks.*` tools; to migrate, drop references to `hooksOperations` and
`BACKOFFICE_PERMISSION.hooks.read`.
