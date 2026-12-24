# @fragno-dev/workflows

## 0.1.2

### Patch Changes

- daeb54e: fix: the client is built from the server's routes, so its schemas and error codes match
  them
- 5e0e540: fix: `createBatch` validates its workflow and remote workflow name whatever the batch
  holds, and throws `WorkflowNotFoundError` for an unknown workflow
- 9861d8d: feat: add `expireRunSteps` and `lastRunFinishedBefore`, which delete the step history of
  runs that finished in a range and drop the runs from replicas, keeping them in the database and
  recording when in `stepsExpiredAt`; a failed step of such a run can't be retried, and a restart
  publishes it to replicas again
- f9cd5b0: feat: add the `prepareCreationParams` config option, which prepares the params of runs
  the routes create and commits service calls with them
- 5e0e540: feat: add `WorkflowServiceError`, which every service error extends, and the
  `getInstance` service; routes answer service errors by their code and propagate any other error
- af683f4: feat: `checkpoint: "step"` workflows commit finished steps in place and keep running in
  the same tick, instead of replaying in a new tick for every step.
- af683f4: feat!: any tick resumes every wait due by its time, a tick with nothing to do skips the
  workflow code, ticks of one run take turns in a process, and a restarted run no longer waits for
  the run it replaced. Migrate: `waiting` now means only the instance's waits move it on, and an
  instance that continues in a new tick is `active`; `onWorkflowEnqueued` payloads name only their
  instance and carry `runnerVersion: 2`.
- af683f4: fix: sleeps, event timeouts, and retry delays count from when the step started waiting; a
  late tick settles a race by the earliest deadline; a failed dispatcher notification after a commit
  fails the tick's hook, not its workflow; and a step's `tx` refuses work once the step settled.
- Updated dependencies [d041ec7]
- Updated dependencies [717d32f]
  - @fragno-dev/db@0.5.2
  - @fragno-dev/lofi@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [e2d915a]
- Updated dependencies [1fc5866]
- Updated dependencies [d8f7f88]
- Updated dependencies [7cf9c08]
- Updated dependencies [8187bcf]
- Updated dependencies [73f9e4c]
- Updated dependencies [132f524]
- Updated dependencies [2b0682d]
  - @fragno-dev/db@0.5.1
  - @fragno-dev/lofi@0.1.1

## 0.1.0

### Minor Changes

- 662e7d6: feat: add remote workflow step hosts and make previousEmissions async
- 2c077f3: feat!: remote workflow hosts can call `interruptTick(cause)` on their
  `RemoteWorkflowStepHost` when a tick could not run where they sent it, such as to an unreachable
  executor. The runner discards the attempt in progress, whether a step's or an event consumption's,
  keeps completed steps, and runs the tick again after a delay drawn from the upper half of a
  backoff that starts at 30 seconds and doubles up to 10 minutes; the eighth interrupted tick in a
  row errors the instance, and any other outcome resets the count. Workflows not defined as remote
  cannot interrupt their tick, and catching the thrown error does not undo the report. Custom
  `RemoteWorkflowStepHost` implementations must add `interruptTick`. `workflow_instance` gains an
  `interruptedTicks` column, so run your schema migrations. Scenarios gain
  `runner.advanceTimeAndDrainHooks`, which lets due durable hooks drive ticks with their stored
  payloads.
- 41ff77f: feat!: a step that waits for a sleep, an event, or its next retry now returns a promise
  that stays pending until a later tick resumes it, instead of throwing to end the tick. A tick ends
  once no step is running and the workflow code stops calling new ones. A `catch` around a step sees
  only how it finally ends, and a `Promise.race` or `Promise.any` over steps keeps its winner on
  replay, because replay hands settled steps back in the order they first settled (the new
  `settledOrder` column on `workflow_step`).

  Workflow code may now await only steps: awaiting other I/O between steps fails the run with
  `WorkflowStalledError`. A `step.do` callback can no longer call steps; doing so fails the step
  with `WORKFLOW_STEP_NESTED_IN_DO`, without retries.

  Remote workflows run their code under the same tick driver, `createWorkflowTick` from
  `@fragno-dev/workflows/workflow-tick`, in their own realm. `RemoteWorkflowStepHost` methods no
  longer take a parent scope, return a `WorkflowStepCallOutcome` (settled with its settle order, or
  parked) instead of throwing a suspension, and expose `settledOrders` to replay; the remote code
  reports an idle tick with `reportIdle()`. `RemoteWorkflowSuspendedError` and the remote suspension
  helpers are removed.

### Patch Changes

- d41c937: fix: await scenario emission pump shutdown before releasing its database context.
- 766f977: perf: bound live workflow emission memory and remove snapshot APIs.
- 632534d: perf: delete terminal workflow emissions and outbox mutations in bounded bulk operations.
- 6c55570: fix: resolve environment-neutral runtime modules through one canonical build.
- 0cf8414: fix: Stop polling idle workflow steps while preserving event delivery, lifecycle writes,
  and failed-flush retries. Pass `polling: "interval"` to `BufferedDatabasePump` for existing
  polling behavior or `polling: "on-demand"` for writer-only scheduling; observer leases require
  interval mode. Migrate scope and log metrics from `successfulFlushCount` and `emptyFlushCount` to
  `flushCount`, `eventPollCount`, and `applicationEmissionsFlushed`.
- ae415ff: fix: retry workflow step inserts when Durable Object query errors wrap SQLite unique
  conflicts.
- bceb49b: fix: cap retry execution at max attempts and stabilize status pagination
- 1321f24: fix: accept stable event ids in typed workflow event routes.
- 5f98d46: feat: make workflow event sends idempotent with optional event ids.
- d961df2: feat add reactive Lofi runtimes and query stores, and export the workflow schema
  entrypoint.
- 26f85f9: feat: support named remote workflow instances
- 0ac90aa: fix: clean up terminal workflow step emissions in replay-safe, bounded durable pages.
- 3cafbe1: fix: wait for durable Pi command steps instead of transient agent emissions.
- ff3673f: feat: expose id-based workflow status, history, events, and reusable param validation.
- fda1ff9: fix: enqueue workflow ticks for all non-terminal events and add runner-scoped scenario
  APIs.
- 3734573: fix: treat same-process buffered pump scope collisions as workflow runner contention
- 248cd29: feat: queue host-authorized durable hooks on remote workflow step success or terminal
  failure.
- a56b18f: feat: infer remote workflow input types from Standard Schema definitions.
- 7a60491: fix: bind buffered pump schedulers to active actors so polling work drains with its
  owner.
- fa21507: fix: restore interrupted Pi agent turns from live step emissions and publish commit
  markers.
- 42353ac: feat: add workflowServiceCalls for creating workflow instances from step transactions
- 6c10a63: fix: filter stale live step emissions after a competing epoch commits.
- 6232259: fix: distinguish terminal hook transitions during failed-step retries.
- f856070: Ensure all non-private packages include repository metadata in their `package.json`
  entries.
- 69a3a79: feat: allow workflow and Pi fragments to declare typed request contexts.
- b41824f: feat: add waitForEvent onConsume hooks for event consumption side effects
- 6edb80b: fix: make public workflow instance creation idempotent by instance id.
- d1bf2fb: fix: accept dot-separated workflow event types.
- 5c98261: fix: add bounded diagnostics for failed workflow step emission flushes
- 49c4a9b: fix: restore workflow event timestamps as dates when replaying completed waits.
- 144bcd6: feat: validate that workflow events target the expected remote workflow.
- 7507d49: feat: add typed workflow hooks and fragment-aware durable hook test helpers.
- 397aba2: fix: allow workflow instances to be created without a read phase.
- 68c25c7: feat: make Pi harness execution workflow-native with canonical recovery.
- ac47467: feat: report the event types a run still waits for as `waitingFor` on the instance route,
  and export `pendingWaitEventTypes` and `isAbandonedWorkflowStep` from
  `@fragno-dev/workflows/pending-waits`
- 168684e: feat: add generation-aware workflow restarts and failed-step retry management.
- 073f89b: feat: scope workflow instance ids by workflow name.
- b2ec50f: fix: Report workflow callback and pump-finalization durations and outcomes separately,
  including finalization failures. Migrate log consumers from
  `fragno.workflow_step_emissions.completed` to `fragno.workflow_step_attempt.finished`; use
  `callbackOutcome` and `finalizationOutcome` rather than interpreting completion as a committed
  step.
- eb01668: feat: add opt-in checkpoints between sequential top-level workflow steps.
- 482fa2b: feat: allow workflow step transactions to create events for local workflow instances.
- b93067c: feat: expose workflow step lifecycle and identity projection helpers
- 267a5e3: feat: include workflow context in terminal hooks and allow scoped identifiers
- 662550a: feat: pass the delivering hook's `HookContext` to `onWorkflowTerminal`
- 952e867: fix: skip a tick that meets a concurrent tick's step even when workflow code or a remote
  workflow turns the conflict into an ordinary error.
- 41ff77f: fix: a wake or retry tick that arrives before every waiting step is due now runs instead
  of rescheduling itself to the earliest deadline. Each step resumes only when its own time has
  come, so a checkpointed branch no longer waits for a sleep or event timeout beside it.
- 41ff77f: fix: an interrupted tick schedules the tick of every step it left waiting, such as a
  sleep or a retry, as a suspended tick does. Its rerun finds those steps already waiting, so before
  this a sleep first reached in an interrupted tick never woke.
- c58077c: fix: commit live event consumption with successful workflow steps.
- 89a4489: feat: add Lofi-backed workflow scenario and step recording test helpers.
- 102238e: fix: return nextCursor for instance pagination and reject terminal management actions.
- 5559ef7: feat: `restartOrCreateInstance` takes `restart: null` to create an instance only when
  none with its ID exists, leaving an existing one unchanged whatever its status.
- 68c03ce: feat: add a workflow instance retry management API.
- a1a86af: feat: a workflow's event carries `runGeneration`, which run of its instance it is, so
  work a restarted instance does can be told apart from its earlier runs'.
- 0b0d246: fix: a tick that suspends now waits for the steps started beside the suspending branch,
  so a `Promise.all` sibling keeps its result. Each waiting step schedules its own tick, and a wake
  or retry tick resumes only the steps due by its time.
- eea94c2: fix: persist workflow step emissions with database timestamps.
- 3712e27: feat: persist workflow step emissions for durable history and replay.
- e3c210f: feat: a step's transaction carries `stepKey`, the step's identity in its instance (such
  as `do:fetch#1`), so a host can attribute what a step's callback does to that step.
- 28974f4: feat: add workflow step live state support and richer workflow test helpers
- e8845d1: feat: emit hooks when workflow instances reach terminal states.
- Updated dependencies [0d4cbe8]
- Updated dependencies [2797663]
- Updated dependencies [fcecfed]
- Updated dependencies [d2da73f]
- Updated dependencies [cff3b99]
- Updated dependencies [fcd0179]
- Updated dependencies [4db850e]
- Updated dependencies [766f977]
- Updated dependencies [9c894a8]
- Updated dependencies [27b7db5]
- Updated dependencies [9419f78]
- Updated dependencies [73e14d7]
- Updated dependencies [a8010b8]
- Updated dependencies [26a21e3]
- Updated dependencies [eb6ea3e]
- Updated dependencies [71b0233]
- Updated dependencies [0186a7a]
- Updated dependencies [4fd5010]
- Updated dependencies [2ab64f4]
- Updated dependencies [3f9d1bb]
- Updated dependencies [867bc9d]
- Updated dependencies [8b651fe]
- Updated dependencies [b79e697]
- Updated dependencies [c1314be]
- Updated dependencies [767c934]
- Updated dependencies [b854e42]
- Updated dependencies [c13b6c7]
- Updated dependencies [e6d80bb]
- Updated dependencies [d9a5ffe]
- Updated dependencies [a15bcc2]
- Updated dependencies [719ac3b]
- Updated dependencies [d1b4bd9]
- Updated dependencies [83bea0b]
- Updated dependencies [9a01df4]
- Updated dependencies [d92f4ce]
- Updated dependencies [1d2125e]
- Updated dependencies [fc794d7]
- Updated dependencies [0cf8414]
- Updated dependencies [fe0e92d]
- Updated dependencies [20324e7]
- Updated dependencies [6b028b6]
- Updated dependencies [c1255e4]
- Updated dependencies [318921d]
- Updated dependencies [92adef0]
- Updated dependencies [7e2d989]
- Updated dependencies [d62cc57]
- Updated dependencies [8c1069d]
- Updated dependencies [ae415ff]
- Updated dependencies [204bbb7]
- Updated dependencies [8a60280]
- Updated dependencies [2b8f4b7]
- Updated dependencies [a7bf719]
- Updated dependencies [9ea7170]
- Updated dependencies [187d67e]
- Updated dependencies [aff91d1]
- Updated dependencies [03d5a5c]
- Updated dependencies [20380f5]
- Updated dependencies [a28094e]
- Updated dependencies [75dc7ea]
- Updated dependencies [b4fc242]
- Updated dependencies [385361f]
- Updated dependencies [033a643]
- Updated dependencies [c41c1e2]
- Updated dependencies [bfe589e]
- Updated dependencies [6cc8f36]
- Updated dependencies [a5a755a]
- Updated dependencies [65ab8ab]
- Updated dependencies [882ef4d]
- Updated dependencies [4dc8429]
- Updated dependencies [cd7cfc9]
- Updated dependencies [b83dfa6]
- Updated dependencies [5cc4ec0]
- Updated dependencies [4090296]
- Updated dependencies [dfeb582]
- Updated dependencies [d961df2]
- Updated dependencies [eaf1adb]
- Updated dependencies [a997288]
- Updated dependencies [83e7876]
- Updated dependencies [54cbdca]
- Updated dependencies [0e32b6a]
- Updated dependencies [b9a5ffd]
- Updated dependencies [5cc4ec0]
- Updated dependencies [da2b63f]
- Updated dependencies [360641f]
- Updated dependencies [4ac6786]
- Updated dependencies [b5b0b7f]
- Updated dependencies [770658d]
- Updated dependencies [377cece]
- Updated dependencies [bc71caa]
- Updated dependencies [6da3e68]
- Updated dependencies [c4e555d]
- Updated dependencies [043547a]
- Updated dependencies [9b8d042]
- Updated dependencies [fc794d7]
- Updated dependencies [cf37386]
- Updated dependencies [b702d0f]
- Updated dependencies [f42c8c6]
- Updated dependencies [9cd79f3]
- Updated dependencies [7a625f6]
- Updated dependencies [d689267]
- Updated dependencies [49ca4fb]
- Updated dependencies [0e63275]
- Updated dependencies [4944ecf]
- Updated dependencies [d9ac2a3]
- Updated dependencies [4e5d611]
- Updated dependencies [2dbc550]
- Updated dependencies [2dbc550]
- Updated dependencies [7405040]
- Updated dependencies [04fac88]
- Updated dependencies [b40a129]
- Updated dependencies [5256cee]
- Updated dependencies [6c0de3b]
- Updated dependencies [f297b5d]
- Updated dependencies [caf581b]
- Updated dependencies [02e29d4]
- Updated dependencies [7de0078]
- Updated dependencies [ff3673f]
- Updated dependencies [d7236a2]
- Updated dependencies [1e1088b]
- Updated dependencies [9e2ee05]
- Updated dependencies [3734573]
- Updated dependencies [1c57f29]
- Updated dependencies [2e7263b]
- Updated dependencies [801e6ab]
- Updated dependencies [8e31918]
- Updated dependencies [f510d32]
- Updated dependencies [48c0094]
- Updated dependencies [7a60491]
- Updated dependencies [6649e1f]
- Updated dependencies [3570c2a]
- Updated dependencies [d125074]
- Updated dependencies [8afaf3d]
- Updated dependencies [2d729a4]
- Updated dependencies [85be413]
- Updated dependencies [92902c5]
- Updated dependencies [fa21507]
- Updated dependencies [79055dd]
- Updated dependencies [e7b36e1]
- Updated dependencies [a61b3a5]
- Updated dependencies [4191070]
- Updated dependencies [4dc14bf]
- Updated dependencies [3328fe3]
- Updated dependencies [a64dc64]
- Updated dependencies [ea8ea88]
- Updated dependencies [5599183]
- Updated dependencies [e2cad8d]
- Updated dependencies [93bc657]
- Updated dependencies [5e0cfe8]
- Updated dependencies [9919fdd]
  - @fragno-dev/db@0.5.0
  - @fragno-dev/lofi@0.1.0
  - @fragno-dev/core@0.2.3

## 0.0.3

### Patch Changes

- Updated dependencies [0020e39]
  - @fragno-dev/core@0.2.2
  - @fragno-dev/db@0.4.1

## 0.0.2

### Patch Changes

- 4d141f8: fix: remove development exports from published packages
- ff7f461: refactor: streamline runner hooks and remove workflow bindings
- 99827a4: feat: type workflow state restore by workflow name
- 2d2e728: feat: add workflow scenario DSL
- 211d6cd: feat: add live workflow state snapshots for Pi session detail routes
- 3832fa1: feat: remove legacy pause fields and waitingForPause status
- f042c9d: feat: add typed workflow state restore support
- 91a2ac0: fix: execute step-scoped mutations inside step boundary commits
- 91a2ac0: feat: add WorkflowStepTx API for step-scoped mutations
- 94a593f: feat: add WorkflowStepTx.onTerminalError.mutate for terminal step failures
- bb1b92b: fix: move workflows client export to a dedicated subpath
- 0cc2c9e: fix: use db time for workflow runner scheduling
- 387431b: fix: require workflows test harness to receive a test builder
- Updated dependencies [8a96998]
- Updated dependencies [3e2ff94]
- Updated dependencies [f34d7d7]
- Updated dependencies [4d141f8]
- Updated dependencies [c8841b5]
- Updated dependencies [83f6223]
- Updated dependencies [ae54a60]
- Updated dependencies [7dd7055]
- Updated dependencies [e178bf4]
- Updated dependencies [d2f68ba]
- Updated dependencies [567c3b3]
- Updated dependencies [75191db]
- Updated dependencies [d395ad2]
- Updated dependencies [75407f3]
- Updated dependencies [8a2da9d]
- Updated dependencies [bfdd4b1]
- Updated dependencies [3ffa711]
- Updated dependencies [c2c3229]
- Updated dependencies [e559425]
- Updated dependencies [fc5c256]
- Updated dependencies [93fa469]
- Updated dependencies [14e00b1]
- Updated dependencies [f33286c]
- Updated dependencies [b3ad7eb]
- Updated dependencies [95cdf95]
- Updated dependencies [eabdb9c]
- Updated dependencies [9eeba53]
- Updated dependencies [49a9f4f]
- Updated dependencies [dcba383]
- Updated dependencies [c895c07]
- Updated dependencies [ed4b4a0]
- Updated dependencies [1102ce0]
- Updated dependencies [2ae432c]
- Updated dependencies [ad2ef56]
- Updated dependencies [9f87189]
- Updated dependencies [0f9b7ef]
- Updated dependencies [6d043ea]
- Updated dependencies [fe55a13]
- Updated dependencies [01fc2cb]
- Updated dependencies [f4aedad]
- Updated dependencies [f042c9d]
- Updated dependencies [0176aa8]
- Updated dependencies [00f2631]
- Updated dependencies [c13c1c1]
- Updated dependencies [0a6c8da]
- Updated dependencies [7a40517]
- Updated dependencies [91a2ac0]
- Updated dependencies [7bda0b2]
- Updated dependencies [c115600]
- Updated dependencies [b84a3d0]
  - @fragno-dev/db@0.4.0
  - @fragno-dev/core@0.2.1

## 0.0.1

### Patch Changes

- 656be22: feat(workflows): add client hooks, helpers, and browser builds for workflow fragments.
- 7e1eb47: feat(db): add processAt scheduling and reusable durable hooks dispatchers.
- e450c6e: feat(workflows): simplify workflow routes and include instance createdAt in instance
  listings.
- 3041732: fix: run durable hooks off-request and relax pending task leases
- afb06a4: feat(core,wf): add FragnoRuntime defaults and require runtime in workflows config.
- 37810d6: fix(workflows): return updated task fields when claiming workflow tasks.
- c770b69: perf(fragment-workflows): reduce runner roundtrips and require OCC checks
- Updated dependencies [f569301]
- Updated dependencies [dbbbf60]
- Updated dependencies [3e07799]
- Updated dependencies [20a98f8]
- Updated dependencies [1902f30]
- Updated dependencies [15e3263]
- Updated dependencies [208cb8e]
- Updated dependencies [33f671b]
- Updated dependencies [fc803fc]
- Updated dependencies [0628c1f]
- Updated dependencies [7e1eb47]
- Updated dependencies [301e2f8]
- Updated dependencies [5f6f90e]
- Updated dependencies [1dc4e7f]
- Updated dependencies [2eafef4]
- Updated dependencies [3c9fbac]
- Updated dependencies [a5ead11]
- Updated dependencies [7d7b2b9]
- Updated dependencies [c4d4cc6]
- Updated dependencies [d4baad3]
- Updated dependencies [548bf37]
- Updated dependencies [a79e90d]
- Updated dependencies [3041732]
- Updated dependencies [7e179d1]
- Updated dependencies [0013fa6]
- Updated dependencies [7c60341]
- Updated dependencies [afb06a4]
- Updated dependencies [53e5f97]
- Updated dependencies [8e9b6cd]
- Updated dependencies [c5fd7b3]
- Updated dependencies [69b9a79]
- Updated dependencies [5cef16e]
  - @fragno-dev/core@0.2.0
  - @fragno-dev/db@0.3.0
