---
"@fragno-dev/workflows": patch
---

feat: add `expireRunSteps` and `lastRunFinishedBefore`, which delete the step history of runs that
finished in a range and drop the runs from replicas, keeping them in the database and recording when
in `stepsExpiredAt`; a failed step of such a run can't be retried, and a restart publishes it to
replicas again
