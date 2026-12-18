---
"@fragno-dev/workflows": patch
---

feat!: `buildNestedStepKey` is removed and `WorkflowStepIdentity` holds only `stepKey`, since steps
no longer nest. Migrate: build step keys with `buildStepKey`; `parseStepKey` still reads the nested
keys of older runs.
