---
"@leyway/api": patch
---

feat!: operations and integration actions carry `hints`: whether they only read, can overwrite or
delete, are idempotent, and reach outside systems. Migrate: add `hints` to those you define.
