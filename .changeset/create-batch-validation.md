---
"@fragno-dev/workflows": patch
---

fix: `createBatch` validates its workflow and remote workflow name whatever the batch holds, and
throws `WorkflowNotFoundError` for an unknown workflow
