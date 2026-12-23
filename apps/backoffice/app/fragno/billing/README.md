# Usage attribution

Billing is a usage ledger, not an invoice or payment system. Each organization and each user has a
Billing Durable Object, addressed by its scope. Existing organization object addresses and recorded
statements do not change.

`usage-billing.ts` selects the ledger with `backofficeScopeRootOwner`: work in a user's scope, their
projects, and their installed apps belongs to that user. Organization-owned work belongs to the
organization. The event retains its full execution scope for breakdowns. The caller, active
organization, and any future primary organization do not change attribution.

## Required recording

`UsageBilling` is an explicit choice between customer recording and system work. Customer scopes
require the Billing binding; a missing binding is an error, never a reason to skip recording.
Recorders have no optional callback or nullable payer. System work explicitly has no customer.

- Pi installs its billing extension for every agent. Committed model usage is delivered through a
  durable task, with a stable event ID and retries after delivery failures.
- Codemode persists a run and its start hook before executing a guest. The hook records one
  `codemode.executions` event per run, including failed runs. Module builds only compile and do not
  count as executions.
- Prerecorded Reson8 transcription awaits recording its request and reported duration. This
  synchronous producer has no durable outbox; provider success followed by a recording failure fails
  the call rather than pretending it was recorded.
- Realtime Reson8 transcription is relayed through Backoffice (`reson8-realtime.ts`), which counts
  the audio by its bytes, as 16-bit PCM, and records an event every 30 seconds of audio and when the
  stream ends, under IDs of the stream and its sequence. Each event is built once and recorded as
  built, one at a time, so an event whose reply was lost is recorded once. An open stream retries an
  event with backoff for as long as it takes: dictation rides out a Billing outage until more than a
  minute of audio waits to be recorded, and is then closed (1013). A closed stream retries what is
  left for 25 seconds, within the 30 seconds `waitUntil` gives it, and fails its `waitUntil` if
  usage could not all be recorded. There is no durable outbox: a Worker that dies with a stream
  loses its unrecorded audio, under a minute and a half.
- Transcription records its cost at the source, in the provider's currency: `transcription.cost` in
  nano-EUR at Reson8's list price for `rumble-2`, the model Backoffice asks for, by the started
  second (`reson8-usage.ts`), beside `transcription.audio` in milliseconds. It is no AI cost in
  nano-USD, and not limited; what clients pay for it is decided from it later.
- Browser Run Quick Actions, `web.extract` and `cloudflare.browserRunCapture`, record the
  `browser-run.time` milliseconds Cloudflare reports in each response's `x-browser-ms-used`, the
  unit it bills by. They record like Reson8, after the provider succeeds and without an outbox.
- Sandboxes record `sandbox.instance.<instance type>` seconds, from the attempt to start a container
  until it stops. Each run's meter in the sandbox manager bills at least hourly through durable
  hooks, splits usage at UTC month starts, and stops at the container's lease if the manager never
  stops it. Instance time also prices CPU: Cloudflare bills CPU by active use, which only the
  container could report, and its user could forge.

Browser dictation streams directly to Reson8 and is not measured here. Workflow ticks do not yet
record their own executions. Sandbox network egress is not measured. Browser Run crawls are not
measured: a crawl is a job whose browser time accrues after the call that starts it. These are
measurement gaps, not exceptions allowing customer usage with a missing billing dependency.

## Allocation

Every event also carries an allocation (`BackofficeAllocation` in
`@leyway/api/v0/shared/allocation`): whom, inside the ledger that pays, the usage is for. Allocation
never changes who pays; it labels usage so its owners can report what it was for: an installed app,
what each of its customers and tasks cost, and Backoffice, what each workflow cost. An allocation
holds each owner's labels under its own key, `app:<appId>` or `backoffice`, and is `{}` when
unallocated. An owner's labels are paths, one per axis it names, each placing the work in a tree it
defines, coarsest first, such as `{ client: [clientId, administrationId, taskId] }`. Work keeps
every owner's labels, so an app's request that starts a workflow is labelled by both. Allocations
stored before Backoffice labelled usage, as `{ kind: "app", appId, paths }` or
`{ kind: "unallocated" }`, read as today's (`storedBackofficeAllocationSchema`); Billing reads every
event's that way. A path is a hierarchy, not a set of dimensions: each segment only splits the one
before it, so usage reads along a path's prefixes. Axes are independent ways of grouping the same
usage, such as by client and by person. An allocation need not name every axis, so an axis totals
the usage of the allocations that named it, and totals across axes count usage more than once.

Only an installed app sets one, for the work of its own API requests, with the `Leyway-Allocation`
header (`{"paths": {"client": [...]}}`, at most 4 axes of at most 8 segments, and 1,024 characters
as JSON, as everything the work starts stores a copy), and Backoffice adds the app's ID from its
credential. Segments are opaque identifiers, of letters, digits, and `. _ : / -`: ledgers outlive
what they name, so they must not hold names or emails. A user credential sending the header is
refused. Apps label only their own work, and only Backoffice adds its labels: an allocation is part
of every execution's provenance, beside its actors and scope restriction, and everything the work
starts inherits it: the events it fires, and from them the workflows routes start
(`createAutomationRuntimeExecution`); codemode runs; agent turns and subagents; and the model calls,
searches, Workers AI runs, Browser Run actions, and transcriptions they make. `send_workflow_event`
does not relabel a run.

Backoffice labels workflow runs on two axes (`workflow-allocation.ts`):

- `workflow: [scope, file, instance, generation, step]`: the scope a workflow file is in
  (`backofficeScopePathSegment`), the file's path, the run's instance ID, which run of the instance
  it is (`runGeneration`, as a route that restarts an instance runs it again from scratch), and the
  step by its key, such as `do:fetch#1` for the second step of that name. Work outside steps stops
  at the run.
- `steps: [scope, file, step]`: the step by its name, so a step's occurrences, in a run and across
  runs, add up, as do steps of one name and different types, which a workflow's health counts as
  one; work outside steps stops at the file.

Unlike apps' segments, these are names a workflow's author chose, kept as they are: the ledger keeps
them after the workflow is gone, so they are the exception to opaque identifiers, and workflow
authoring guidance tells authors to keep personal data out of them. A segment holds no control
characters and at most 1,024 others, so names that differ only there share a node; a step's name is
shortened so its key still parses.

A run is labelled as it executes (`codemode-workflow.ts`), whoever started it, so runs that started
before the labels existed are labelled from their next step; a run another workflow started is its
own file's, so no usage counts for two files. An agent's inline workflow (`inline-workflow.ts`) is
part of the task that scheduled it and keeps that task's labels, such as the saved workflow step
that prompted the agent, rather than labelling a file that runs once. Each step's callback calls
tools that act as the step: the runner gives the step's key to its callback (`tx.stepKey`), the
Codemode host gives the guest a token for the step's tools, and the guest passes it with each call
the callback makes, so steps running side by side are told apart. Agents a step prompts bill their
turns to it.

Reads follow the tree, one node at a time, and read only a node's rows and its children's: a scope's
node lists its files, without reading their runs; a file's node on `steps` its steps this month; a
run's node its steps. A scope's Workflows page shows each file's monthly cost, each step's this
month as a column of the workflow's steps, and a run's cost by step
(`dashboard/workflow-costs.server.ts`). A file past the 200 costliest has no cost shown rather than
none, and the tab says "recorded", as usage from before the labels is in no file's cost. Nothing
reads a file's own node on `workflow`, which would rank every run of the month
(`ranksWorkflowRuns`). A step named after its item, such as `save ${id}`, is a child of its file per
item on `steps`, which its file's read ranks.

The usage page explores a ledger's allocation trees for a month: the roots of every owner's axes
(`getAllocationRoots`, the month's rows at depth 0), then a node and its costliest children, by kind
of work (`usage-explorer.tsx`), down to a workflow file on `workflow`.

A prompt joins a running turn only when its allocation equals the turn's, all paths alike, so each
turn's usage has one allocation.

Pi bills each conversation's usage to the allocation of its turns. Admitting a turn in a
conversation, or a compaction, closes the usage up to then for the earlier turn's allocation, so a
delivery splits each conversation's usage at its turns' boundaries; a subagent is a conversation of
its own. Usage Pi cannot attribute, such as what conversations used before allocations existed, is
billed unallocated. A follow-up admitted while an earlier turn still runs takes over the rest of
that turn's usage.

Usage that serves no one unit of work stays unallocated: sandboxes, which outlive the run that
started them and serve later ones, and emails a person's address queued.

AI cost is recorded twice per charge: in `ai.cost.total`, which limits and statements use, and in
the meter of the kind of work it paid for (`BACKOFFICE_AI_COST_METERS`): `ai.cost.agents` for
agents' turns, `ai.cost.models` for classification, extraction, and image generation,
`ai.cost.workers-ai`, and `ai.cost.web-search`. Charges recorded before kinds existed are in the
total only.

An owner's allocations are trees, one per axis, and `billing_allocation_tracker` keeps what AI cost
at each node, per period and cost meter, and transcription's audio and cost in nano-EUR, which a
node's cost reports apart, as `transcription`; it tracks no other meters. Children rank by AI cost
alone. A node's path is its owner's key, which keeps owners apart, then the axis and the node's
segments, joined by a control character no part may hold (`allocation-paths.ts`); its depth is its
number of segments. Each charge adds to every node on its allocation's paths, from each axis's root
to the path itself, in the unit of work that records the event, so nodes are exact as the existing
trackers are. A node therefore holds everything under it, and a node with its children is one index
range, `(period, depth, path, meter)`, whatever is deeper. `billing_event` keeps the allocation.
Unallocated usage has no allocation rows, so an axis's root reconciles to the owner's allocated
cost, not to the ledger's total.

Installed apps read their own allocations, in the ledger of the scope's root owner, with
`billing.allocations.branch`, which needs `billing.readAllocations`: what a node cost in up to
twelve months; and in those of them its children are read in, which may be fewer, such as only the
latest of a history, what of that is its own, allocated to its path and none of its children, and
what its costliest children cost, at most 200 ranked by their cost over those months, with the
others counted and summed; each by kind, with what was charged before kinds as `uncategorized`.
Billing reads the node's rows in its months, and ranks every child that cost anything in the
children's months, one row per child, month, and cost meter, but builds only those it returns. A
caller showing a node's history reads its children in the month it lists them for only. An app walks
its tree by reading a child's path. Only the installation's credential reads it, and only in the
owner's own scope, under no narrower ceiling: the ledger holds the owner's usage across its
projects. Every role but system administrators is denied `billing.readAllocations`, so an app acting
for a member cannot.

`billing.allocations.node` is the read it replaces, deprecated until the apps calling it read
branches: its children are read in every month the node is, ranked by the months it names, and the
node's own cost is in each month. Billing answers it with the branch's read, its children read in
every month. The billing object serves both, so the web Worker of the release before, which reads
nodes, keeps working while a release activates the object host first (`getAllocationNode`).

## Usage limits

Each root owner, an organization or a user's personal account, has limits per UTC month on its
`ai.cost.total` and on `email.sent`, the emails a person sends from their email address.
`usage-limits.ts` holds the deployment defaults: $10, and 100 emails, which are free but spend the
shared domain's reputation. Workers AI counts toward the cost by its neurons, and `web.search` by
its search engine's list price, so neither has a limit of its own. The owner's Billing object keeps
limits an administrator set in `billing_limit`; a meter without a row has the default.
`admin.usage-limits.set --org <slug> | --user <id> --meter <meter> --limit <amount | unlimited | default>`
sets them, in USD or whole emails. `admin.usage-limits.get --org <slug> | --user <id>` shows the
effective limits, current usage, and whether each limit is default or custom. Add `--format json`
for structured output.

Work that records usage on a limited meter checks the owner's limits before it starts, through
`checkUsageLimits`: Pi prompts, manual compactions, `models.classify`, `models.generateImage`,
`models.extract`, Workers AI runs, `web.search`, and sent email. The Resend Fragment's durable hook
records each email an address queued, once, as `email-sent:<emailId>`. Once usage reaches a limit,
they are refused with `USAGE_LIMIT_EXCEEDED`; prompts and compactions answer `403`, so automations
do not retry them. Resending a prompt's request ID is not new work: it recovers the receipt of the
prompt it first admitted. System work is never limited, and a customer whose Billing cannot answer
is refused like one without the binding.

Nothing is reserved. Admitted turns run to completion, and usage arrives after the work that
recorded it, so an owner can end a month somewhat past its limit. Notifications, queued items, and
compactions within a turn continue work that was already admitted, and are not checked. Codemode
executions, transcription, and sandbox instance time are not limited.

## Statements

`/backoffice/usage` reads only the authenticated user's ledger. There is no caller-selected user ID.
`/backoffice/organizations/:orgSlug/billing` retains its organization membership check. Both pages
show usage, not an amount due, and the current month's limits.

Future invoicing may combine an organization's ledger with eligible users' ledgers according to a
primary-organization policy. Do not move or duplicate events to implement that policy. Which
relationship applies to a billing period is deliberately undecided.

## Reading usage

Agents and API callers read ledgers with `billing.readUsage`. It is not `billing.readAllocations`,
which reads only an app's own labels: an app holding that one must not see everything else its owner
spends. `billing.read` is that permission's deprecated name. Records keep whichever name they were
written with; only the kernel reads a grant of `billing.read` as one of `billing.readAllocations`
(`backofficePermissionSatisfies`), so registering, installing, and routes compare permissions as
written. People hold `billing.readUsage` in every scope they have a role in: every member of an
organization, as its usage page shows them, in the organization's apps' workspaces, a person in
their own workspace, and an organization's administrator in a member's. Apps hold it only if they
request it.

`billing.usage.scope` (`billing.scopeUsage`) reads what the current scope used in a month, in one
read of the ledger (`getScopeUsage`): its own meters, which exclude its projects' and apps', as each
is a scope of its own, and its costliest workflow files. A ledger keeps each scope's trackers, so
this reads only the scope's, and works under a credential restricted to it. It is the only read.
Another scope is read through its scoped context, `context.project(id).billing.scopeUsage(...)`,
which the kernel admits only where the caller may act. Summing the scopes a caller reads totals only
those: deleted projects, which no one can list, are in none of them, so the usage page's statement
stays the owner's total.

System administrators reach no foreign organization through scoped contexts, so they read any scope
but System from System with `admin.usage.scope --scope <scope>`, which returns the same shape.

## Upgrade

The Pi directory and Codemode schemas append migrations dropping the obsolete organization-payer
columns without resetting conversations, runs, or statements. Existing workflow execution snapshots
are read without their old payer selection; new work follows their stored execution scope.

An old Codemode start hook retains its recorded organization destination when delivered or retried.
Pi upgrades its stored agent configuration while retaining the legacy destination separately. Old
billing task checkpoints keep that destination, even if Billing accepted an event before its local
acknowledgement was committed. New checkpoints explicitly select owner attribution. Existing billing
watermarks are preserved, so acknowledged model usage is not backfilled into a second ledger.

Historical organization statements remain where they were recorded. This upgrade does not move
previously attributed usage between ledgers.
