---
"@fragno-dev/workflows": patch
---

feat!: any tick resumes every wait due by its time, a tick with nothing to do skips the workflow
code, ticks of one run take turns in a process, and a restarted run no longer waits for the run it
replaced. Migrate: `waiting` now means only the instance's waits move it on, and an instance that
continues in a new tick is `active`; `onWorkflowEnqueued` payloads name only their instance and
carry `runnerVersion: 2`.
