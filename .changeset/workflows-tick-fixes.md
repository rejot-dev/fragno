---
"@fragno-dev/workflows": patch
---

fix: sleeps, event timeouts, and retry delays count from when the step started waiting; a late tick
settles a race by the earliest deadline; a failed dispatcher notification after a commit fails the
tick's hook, not its workflow; a step's `tx` refuses work once the step settled; and an error a
step's callback throws fails the step even when it is named like the runner's internal suspension.
