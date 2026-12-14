---
"@leyway/api": patch
"@leyway/client": patch
---

feat: add `@leyway/api/v0/shared/file-system`, which names the file system's roots and the paths in
them the system gives a meaning (`FILE_ROOTS`, `WORKSPACE_PATHS`, `STATIC_PATHS`, `SYSTEM_PATHS`),
and converts between workspace paths and Upload file keys. `SHARED_MOUNT_POINT`,
`MARKETPLACE_LOCK_PATH`, and `piAgentAttachmentsKeyPrefix` are removed: to migrate, use
`FILE_ROOTS.shared`, `WORKSPACE_PATHS.marketplaceLock`, and `agentAttachmentsKeyPrefix` from the new
module. Downloading the workspace root with `@leyway/client` now fails before any request.
