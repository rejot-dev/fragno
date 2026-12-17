---
"@fragno-dev/workflows": patch
---

feat: `checkpoint: "step"` workflows commit finished steps in place and keep running in the same
tick, instead of replaying in a new tick for every step.
