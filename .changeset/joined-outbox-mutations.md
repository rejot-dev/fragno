---
"@fragno-dev/db": patch
---

feat: joined rows can carry their outbox mutations too: call `withOutboxMutations()` in a `joinOne`
or `joinMany` builder, so one retrieval finds the history to delete with a row and the rows joined
to it.
