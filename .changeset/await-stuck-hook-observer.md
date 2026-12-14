---
"@fragno-dev/db": patch
---

feat: `observeStuckProcessingHooks` may return a promise, which the re-claimed hooks wait for before
they run, so an observer can report them before they take the runtime down again.
