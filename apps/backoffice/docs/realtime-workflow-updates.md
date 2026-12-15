# Realtime workflow updates

A workflow run's card, in the agent's conversation or on the dashboard, follows the run as it goes:
each step, each form it waits on, and its result. No page asks the server for a run. Every change a
scope's Automations backend commits is appended to its outbox, the browser keeps a SQLite replica of
that outbox, and the run's card is a live view of the replica.

The details live beside the code:

- `packages/lofi/README.md`: the replica, the replica worker, live views, and the leader tab.
- `app/fragno/lofi/README.md`: what Backoffice replicates and which views read it.
- `app/fragno/pi/README.md`: how a finished run notifies the agent that started it.

## The pieces

```mermaid
flowchart LR
  subgraph Browser["Browser"]
    direction TB
    Page["Page (React)<br/>run card, dashboard"]
    subgraph Leader["Replica worker: a browser Web Worker, the leader tab's"]
      direction TB
      Replica[("SQLite replica<br/>in OPFS")]
      Views["Read views<br/>readWorkflowRuns, ..."]
      Replica --> Views
    end
    Other["Other tabs' replica workers"]
    Views -- "postMessage<br/>only when changed" --> Page
    Other <-- "BroadcastChannel" --> Leader
  end

  subgraph CFWorker["Cloudflare Worker: the React Router app"]
    Route["/api/automations-scoped/:kind/:id/*<br/>authorizes, forwards"]
  end

  subgraph DO["Automations Durable Object: one per scope"]
    direction TB
    Engine["Workflow engine<br/>runs steps"]
    subgraph SQL["The object's own SQLite"]
      Tables[("workflows tables<br/>runs, steps, events")]
      Outbox[("outbox<br/>one entry per commit")]
    end
    Hub["Outbox observation hub<br/>local query every 300 ms<br/>while a stream is open"]
    Engine -- "one transaction" --> Tables
    Engine -- "one transaction" --> Outbox
    Hub -- "SELECT after cursor" --> Outbox
  end

  Replica -- "GET .../_internal/outbox/stream" --> Route
  Route -- "fetch, body passed through" --> Hub
  Hub -. "NDJSON frames, streamed back" .-> Replica
```

- **Automations Durable Object.** Each scope (a person's workspace, an organization, a project, an
  app) has one, with its own embedded SQLite. Its workflow engine runs the scope's runs and writes
  their state to the `workflows` tables. Every commit also appends an outbox entry, in the same
  transaction, with a versionstamp that orders entries.
- **Cloudflare Worker.** The React Router app. Its route `/api/automations-scoped/<kind>/<id>/*`
  (`app/routes/api/automations-scoped.server.ts`) authorizes the scope and forwards the request to
  the scope's object, passing the response body through untouched.
- **Outbox stream and observation hub.** `GET .../_internal/outbox/stream` is Fragno DB's route
  (`packages/fragno-db/src/fragments/internal-fragment.routes.ts`), served inside the object. Each
  open stream registers with the object's observation hub
  (`packages/fragno-db/src/outbox/outbox-observation-hub.ts`), which runs one loop for all of them:
  every 300 ms, a local query for outbox entries after each stream's cursor, written to every stream
  as newline-delimited JSON. The loop runs only while a stream is open, and an open stream keeps the
  object active. Each stream ends after 30 seconds and the browser opens the next.
- **Replica worker.** A browser Web Worker, one per tab and backend
  (`app/fragno/automation/lofi/replica.worker.ts`). The workers of a scope's tabs elect a leader.
  The leader holds the stream, applies it to a SQLite database in the browser's private file system,
  and runs the views every tab asks for.
- **Live views.** A page asks for a named read, such as `readWorkflowRuns` for one run
  (`app/fragno/automation/lofi/reads.ts`), through `useAutomationRead`. The leader runs it again
  after every batch that wrote a table its last run read, and posts the result only when it changed.

## A complete example

Ada has Leyway open in two tabs, both in her personal workspace. In the first, her assistant has
started the workflow `send-invoices` (instance `inv-42`), and the drawer shows its card: the step
`fetch-invoices` is running. The step finishes. Here is everything that happens, and where.

### Where each piece runs

| Piece                       | Runs in                                                                                                                          | Lives                                           |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Run card                    | Tab 1's page, React                                                                                                              | While the drawer shows it                       |
| Replica worker, leader      | Tab 1, a browser Web Worker                                                                                                      | While tab 1 is open and holds the Web Lock      |
| Replica worker, other       | Tab 2, a browser Web Worker                                                                                                      | While tab 2 is open; opens no database          |
| SQLite replica              | Browser's private file system (OPFS)                                                                                             | Kept across visits; a cache, never migrated     |
| `/api/automations-scoped/…` | Cloudflare Worker `rejot-backoffice-web`, the React Router app (`workers/app.ts`)                                                | One request per stream                          |
| Automations Durable Object  | Class `Automations` of the Worker script `rejot-backoffice` (`workers/objects.ts`); one instance per scope: Ada's personal scope | Active while it has work or an open request     |
| Workflow engine, SQLite     | Inside that Durable Object                                                                                                       | With the object; the SQLite is durable          |
| Observation hub             | Inside that Durable Object, in memory                                                                                            | Its loop runs while at least one stream is open |

### Opening the stream

This happened when tab 1 loaded, and happens again every 30 seconds.

```mermaid
sequenceDiagram
  autonumber
  box Browser tab 1
    participant Card as Run card (React)
    participant W1 as Replica worker (leader)
  end
  box Browser tab 2
    participant W2 as Replica worker
  end
  box Cloudflare Worker
    participant Route as automations-scoped route
  end
  box Automations Durable Object, Ada's scope
    participant Hub as Observation hub
    participant DB as SQLite: workflows + outbox
  end

  W1->>W1: wins the Web Lock, opens the replica in OPFS
  W2->>W1: asks over BroadcastChannel, opens no database
  W1->>Route: GET /api/automations-scoped/user/ada/_internal/outbox/stream<br/>(after the cursor in lofi_meta)
  Route->>Route: verifies Ada's token for her scope
  Route->>Hub: fetch into Ada's object
  Hub->>Hub: registers the stream, takes a lease on the poll loop
  Hub-->>W1: started
  Hub->>DB: entries after the cursor
  Hub-->>W1: entry, entry, ... caught-up
  Card->>W1: open the view workflowRuns(send-invoices, inv-42)
  W1->>W1: runs readWorkflowRuns on the replica
  W1-->>Card: fetch-invoices running
```

### The step finishes

```mermaid
sequenceDiagram
  autonumber
  box Browser tab 1
    participant Card as Run card (React)
    participant W1 as Replica worker (leader)
  end
  box Browser tab 2
    participant W2 as Replica worker
  end
  box Cloudflare Worker
    participant Route as automations-scoped route
  end
  box Automations Durable Object, Ada's scope
    participant Engine as Workflow engine
    participant DB as SQLite: workflows + outbox
    participant Hub as Observation hub
  end

  Engine->>DB: one transaction: fetch-invoices complete,<br/>send-emails running, and their outbox entry
  Note over Hub: up to 300 ms until the next tick
  Hub->>DB: entries after the stream's cursor
  DB-->>Hub: the new entry
  Hub-->>Route: entry frame, on the open response
  Route-->>W1: passed through, Brotli-compressed
  W1->>W1: applies it to the replica in one transaction,<br/>noting the workflows tables it wrote
  W1->>W1: reruns views that read those tables:<br/>readWorkflowRuns(inv-42) has changed
  W1-->>Card: postMessage: fetch-invoices done, send-emails running
  W1-->>W2: results of tab 2's views that changed, if any
  Card->>Card: re-renders
```

### Afterwards

- **Nothing new.** Each tick sends a heartbeat instead, so the stream stays open through proxies.
- **30 seconds after the stream opened**, the object sends `rotate` and ends the response. Its
  stream unregisters, and the loop stops if no other stream is open. Tab 1's worker opens the next
  stream after its new cursor, so it misses nothing in between.
- **Tab 1 closes.** Tab 2's worker takes the Web Lock, opens the same replica, which is already
  caught up, and opens its own stream. Its views show their last data until the new leader answers.
- **Both tabs close.** No stream is open, the hub's loop stops, and no one polls Ada's outbox until
  she opens Leyway again. The replica stays in OPFS and catches up from its cursor next time.

## From a step to its card

A step finishes on the server, and the run's card shows it about half a second later.

```mermaid
sequenceDiagram
  autonumber
  participant Engine as Workflow engine<br/>(Automations DO)
  participant DB as workflows tables + outbox
  participant Hub as Observation hub
  participant Worker as Leader's replica worker
  participant Card as Run card<br/>(SessionWorkflow)

  Engine->>DB: commit the step's result<br/>and an outbox entry, in one transaction
  loop every 300 ms
    Hub->>DB: entries after the last versionstamp sent
  end
  Hub-->>Worker: {"type":"entry", ...}
  Worker->>Worker: apply the batch to SQLite,<br/>noting the tables it wrote
  Worker->>Worker: rerun each view whose last run<br/>read one of those tables
  Worker-->>Card: the view's new result,<br/>only if it changed
  Card->>Card: re-render: step done,<br/>next step running
```

The card reads its run with `useWorkflowRunRecords`
(`app/routes/backoffice/automations/script-view/use-script-workflow-runs.ts`), which opens the
`workflowRuns` read for one workflow and instance. The dashboard's runs, the Activity tab, the Map,
and user pages read the same replica through their own views, so one batch updates all of them.

## The stream's life

A stream does not last: the server ends it after 30 seconds and the worker opens the next from where
it stopped. A first visit replays the whole outbox before the views show anything.

```mermaid
sequenceDiagram
  autonumber
  participant Worker as Leader's replica worker
  participant Server as Automations DO

  Worker->>Server: GET _internal
  Server-->>Worker: adapterIdentity, routes
  Note over Worker: the identity names the database,<br/>so a replaced backend starts a new one

  Worker->>Server: GET _internal/outbox/stream<br/>after the cursor in lofi_meta
  Server-->>Worker: started (catch-up target)
  loop catching up
    Server-->>Worker: entry
  end
  Server-->>Worker: caught-up
  Note over Worker: views show from here on

  loop live
    alt new commits
      Server-->>Worker: entry
    else nothing new
      Server-->>Worker: heartbeat
    end
  end
  Server-->>Worker: rotate (after 30 s)
  Worker->>Server: GET _internal/outbox/stream<br/>after the new cursor
```

- **Cursor.** The replica keeps the cursor and the last versionstamp it applied in `lofi_meta`.
  Entries at or below that versionstamp are skipped, so an entry that arrives twice applies once.
- **Catch-up.** `LofiReplicaGate` (`app/fragno/lofi/replica-gate.tsx`) shows the download until the
  replica holds what the backend had when the stream started. A replica that caught up in an earlier
  visit opens at once.
- **Polling.** Where the browser has few connections to spare, a caught-up replica polls the outbox
  instead of holding a stream open (`app/fragno/lofi/browser-replica.ts`).
- **Database.** The database is a cache that is never migrated. A new backend identity or schema
  version opens a new database, which replays the outbox from the start.

## Many tabs, one replica

Only one tab writes the replica and runs views; the others ask it.

```mermaid
flowchart TB
  subgraph TabA["Tab A (leader)"]
    WA["Worker: holds the Web Lock,<br/>opens the replica,<br/>streams the outbox, runs every view"]
  end
  subgraph TabB["Tab B"]
    WB["Worker: opens no database,<br/>relays its page's views"]
  end
  subgraph TabC["Tab C"]
    WC["Worker: relays"]
  end
  WB <-- "view requests and results" --> WA
  WC <-- "view requests and results" --> WA
  WA -. "heartbeat every second" .-> WB
  WA -. "heartbeat every second" .-> WC
```

- The tabs' workers elect the leader with a Web Lock. When the leader closes, the next tab takes the
  lock, opens the replica, and the other tabs send their views again.
- A tab that hears no heartbeat for 10 seconds takes the lock from a frozen leader.
- Each tab answers only its own views, so a view's data goes only to the tab that shows it.

## Answering a form

A run that waits for input shows a form in its card. Submitting it goes to the server, and the card
learns the outcome through the replica, like any other change.

```mermaid
sequenceDiagram
  autonumber
  actor Person
  participant Card as Run card
  participant API as /api/workflows/:scope/...
  participant DO as Automations DO
  participant Replica as Replica worker
  participant Agent as Agent's conversation<br/>(pi-manager view socket)

  Person->>Card: fill in the form, submit
  Card->>API: POST :workflow/instances/:id/events
  API->>API: authorize the scope
  API->>DO: deliver the event
  DO->>DO: the run resumes,<br/>runs its next steps
  DO-->>Replica: outbox entries
  Replica-->>Card: the run's new state
  opt the run ends and replies to an agent
    DO->>Agent: workflows instance.completed notification
    Agent-->>Person: a completion line in the conversation,<br/>linking to the card
  end
```

`sendBackofficeWorkflowEvent` (`app/backoffice-ui/workflow-events.client.ts`) posts the form, and
`app/routes/api/scoped-workflows.ts` authorizes and forwards it. The card shows the submitted form
as done only once the run's new state reaches the replica. The conversation itself does not come
from the replica: it streams from the agent's pi-manager over its view socket, and only the run
cards in it read the replica.

## Runs in other scopes

The agent drawer always holds the person's own assistant, which works in their personal scope but
can start runs in any scope they can reach, such as an organization's project. A run elsewhere is
read from that scope's own replica.

```mermaid
flowchart TB
  Drawer["Agent drawer<br/>personal assistant"]
  Drawer --> Own["Its own runs:<br/>personal scope's replica"]
  Drawer --> Card["A run in another scope<br/>(OtherScopeRun)"]
  Card -- "GET /api/automation-replica-source/:kind/:id" --> Source["Describes that scope's replica:<br/>resolved scope, adapterIdentity"]
  Source --> Open["Opens that scope's replica,<br/>held while the card is mounted"]
  Open -- "streams /api/automations-scoped/:kind/:id/..." --> Server["That scope's Automations DO"]

  subgraph Auth["Each of these requests is authorized"]
    T["by the browser's token:<br/>personal scope and the active organization"]
    M["otherwise by live membership<br/>of the scope's organization"]
    T --> M
  end
```

- The page's layout describes only its own scope's replica, so the drawer asks
  `/api/automation-replica-source` for the personal scope's, and each card of another scope's run
  for that scope's.
- The browser's token acts in one organization, the one whose pages were last open. The replica
  routes and the workflow route accept other organizations the person belongs to by looking up their
  membership (`authorizeBackofficeContextThroughMembership` in
  `app/fragno/auth/backoffice-principal.server.ts`). A token restricted to a scope is never widened.
- All cards in a conversation share one list, keyed by scope and instance
  (`app/routes/backoffice/agents/session-detail/session-workflow.tsx`). A run shown again, or
  completing, leads to its newest card instead of drawing another.

### What changed to keep the drawer on the personal assistant

The drawer used to hold the current scope's assistant and switched conversations whenever the page
changed scope. It now always holds the person's own assistant, which reaches every scope they can.
These are the changes that made runs in other scopes work from it, by the problem each solves:

| Problem                                                                                                                                                                                                                                                              | Change                                                                                                                                                          | Where                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The drawer switched assistants and reloaded on every scope change                                                                                                                                                                                                    | The shell gives the drawer the personal scope and its assistant's path, whatever the page shows; the drawer is no longer keyed by scope                         | `app/components/backoffice/shell.tsx`, `agent-drawer.tsx`, `agent-chat.tsx`                                                                                                                                                                   |
| To open a replica, the browser needs it described: its scope and the backend's `adapterIdentity`. The layout's loader describes only the replica of the scope in the URL, such as Ada Labs', while the personal assistant's runs are in the personal scope's replica | A route describes any reachable scope's replica on request, which the drawer asks for its personal scope, and each card of a run elsewhere for that run's scope | `app/routes/api/automation-replica-source.ts`, `requestAutomationReplicaSource` and `useScopeAutomationReplica` in `app/fragno/automation/lofi/replica.ts`                                                                                    |
| The browser's token covers only the active organization                                                                                                                                                                                                              | The replica routes and the workflow route fall back to live membership of the scope's organization                                                              | `authorizeBackofficeContextThroughMembership` in `app/fragno/auth/backoffice-principal.server.ts`, used by `automation-replica-source.ts`, `automations-scoped.server.ts`, `scoped-workflows.ts`                                              |
| A program could show runs, such as a secret form, only in its own scope                                                                                                                                                                                              | Every scope a program reaches gets a run presenter; shown runs record their scope                                                                               | `withWorkflowRunPresenter` and `createShownWorkflowRuns` in `app/fragno/pi/extensions/backoffice/codemode-tool.ts`; `CodemodeRun.scope` and `codemodeRunKey` in `packages/leyway-api/src/v0/pi-conversation/codemode-result.ts`               |
| The chat drew every run from the conversation's own replica                                                                                                                                                                                                          | A run in another scope is drawn from that scope's replica; cards share one list keyed by scope and instance; a completion's own card stays out of it            | `OtherScopeRun` and `SessionWorkflowsProvider` in `app/routes/backoffice/agents/session-detail/session-workflow.tsx`, `notification-line.tsx`, `backoffice-chat-extensions.tsx`; `packages-private/backoffice-chat/src/messages/messages.tsx` |
| Requests from another scope's pages reached the personal assistant without saying where                                                                                                                                                                              | Connect and the dashboard's Investigate drafts name the scope and its context handle                                                                            | `assistantRequest` in `app/routes/backoffice/agents/assistant-request.ts`, `integrations/connect.tsx`, `askAgent` in `shell.tsx`, `dashboard/dashboard-sections.tsx`                                                                          |
| Pages offered to open another scope's assistant in the drawer                                                                                                                                                                                                        | They open the drawer only for the personal assistant and link to other agents' pages                                                                            | `useOpenScopeAssistant` in `app/components/backoffice/open-agent-drawer.ts`, `agents/agents.tsx`, `dashboard/dashboard-sections.tsx`, the design system's `agent-roster.tsx`                                                                  |
| A drawer already showing the assistant's first turn missed the conversation Connect started                                                                                                                                                                          | Opening the drawer after handing it work reads the assistant again, also during its first read, skipping a prefetch from before                                 | `workGivenAt` in `shell.tsx` and `agent-drawer.tsx`, `useAgentChatData` in `agent-chat.tsx`, `takePrefetchedAgentChatData` in `agent-chat-data.ts`                                                                                            |

Paths without a package are under `apps/backoffice/`.
