---
"@fragno-dev/db": patch
---

feat: add `omitOutbox()` and `publishAsCreate(row)` to updates, which record nothing in the outbox,
or a create of the whole row for replicas that dropped it
