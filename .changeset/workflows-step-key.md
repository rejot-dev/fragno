---
"@fragno-dev/workflows": patch
---

feat: a step's transaction carries `stepKey`, the step's identity in its instance (such as
`do:fetch#1`), so a host can attribute what a step's callback does to that step.
