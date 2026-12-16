---
"@fragno-dev/workflows": patch
---

feat: add `expireRunSteps` and `lastRunFinishedBefore`, which delete the step history of runs that
finished in a range, keeping the runs and recording when in `stepsExpiredAt`; a failed step of such
a run can't be retried
