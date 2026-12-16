---
"@leyway/api": patch
"@leyway/client": patch
---

feat: the System scope has a `/workspace` like every other scope, which the client now uploads to
and downloads from. `FILE_ROOTS.system` and `SYSTEM_PATHS` are removed, and agent exports write
under `/workspace` only; use `FILE_ROOTS.workspace` and `WORKSPACE_PATHS` instead.
