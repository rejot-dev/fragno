---
"@fragno-dev/db": patch
---

fix: each durable hook's outcome is recorded in its own transaction as soon as its attempt settles,
instead of once for the whole claimed batch. A hook that finished is no longer run again when
another in its batch crashes the runtime, and a hook stopped with `failHook`, claimed again, or
replaced under the same ID during its attempt keeps that state without discarding the outcomes of
the others. Recording an outcome is one write; only a conflict, from a changed hook or database
contention, rereads the hook, so contention retries the outcome instead of dropping it, and an
outcome that fails to record fails the run once the other attempts have recorded theirs. The runner
frees each hook's capacity as it finishes, so one slow hook no longer holds back new claims.
`observeAttemptOutcome` reports only outcomes that were recorded.
