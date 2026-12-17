---
"@fragno-dev/workflows": patch
---

fix: sleeps, event timeouts, and retry delays count from when the step started waiting; a late tick
settles a race by the earliest deadline; a failed dispatcher notification after a commit fails the
tick's hook, not its workflow; and a step's `tx` refuses work once the step settled.
