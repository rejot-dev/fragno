# From the assistant's code to its next turn

Leyway's assistant acts by writing JavaScript. The model has one tool for that, `codemode`. The code
runs in a sandbox with no network access, and reaches Backoffice only through tool globals, such as
`state.readFile` or `workflow.list`. Each call is authorized as the person who asked, narrowed by
the agent's grants. What the code returns, logs, or throws becomes the tool result the model reads
on its next turn.

This document is the high-level map. Code references are entry points, not every hop.

## The big picture

```mermaid
flowchart LR
  subgraph PI["PI object (one per agent)"]
    M["Model call<br/>(pi-durable generation)"]
    T["codemode tool"]
    H["Run host<br/>(tool implementations)"]
  end
  subgraph CM["Codemode object (one per scope)"]
    R["Run record, slots,<br/>tool call log"]
  end
  subgraph BR["cf-sandbox-bridge Worker"]
    C["Compile<br/>(worker-bundler, npm)"]
    G["Guest isolate<br/>(Dynamic Worker, no network)"]
  end
  subgraph SO["Scope objects"]
    U["UPLOAD (files)"]
    A["AUTOMATIONS (workflows, events, store)"]
    O["…others"]
  end

  M -- "codemode({ code })" --> T
  T -- "run" --> R
  R -- "execute" --> C --> G
  G -- "tool call" --> R
  R -- "tool call" --> H
  H -- "authorized call" --> SO
  SO -- "value" --> H --> R --> G
  G -- "result, logs, error" --> R --> T
  T -- "tool result" --> M
```

There are four places involved:

1. **The PI object** runs the agent. It calls the model, runs the `codemode` tool, and is where
   every tool implementation the code calls executes.
2. **The scope's Codemode object** records each run and each tool call, and limits how many runs a
   scope has at once.
3. **The sandbox bridge** (`apps/cf-sandbox-bridge`) compiles the code and runs it in a fresh
   Dynamic Worker isolate.
4. **The scope's objects**, such as `UPLOAD` and `AUTOMATIONS`, hold the data the tools read and
   change.

## 1. The assistant asks to run code

```mermaid
sequenceDiagram
  autonumber
  participant Q as PI_MANAGER queue
  participant P as PI object
  participant LLM as Model (Bedrock, OpenAI, Gemini)
  participant T as codemode tool

  Q->>P: dispatch(turn)
  P->>P: arm alarm, record turn, submit input
  P->>LLM: generation (turn re-authorized before each model request)
  LLM-->>P: tool call codemode({ code, dependencies })
  P->>T: run as a durable pi.tool task
  T->>T: authorize the turn (pi.modify for whoever submitted it)
  T->>T: build the tool context and the scope's Codemode runner
```

- The agent loop is `@earendil-works/pi-durable`. Backoffice adds the `codemode` and
  `awaitSubagents` tools through its extension
  (`app/fragno/pi/extensions/backoffice/backoffice-extension.ts`).
- **Who the code acts as.** The run's execution is the person who submitted the turn, with the agent
  appended as a delegate. Every permission check needs both of them to grant it, so the agent's
  definition can only narrow what the person may do
  (`app/fragno/pi/agent/backoffice-agent-context.ts`).
- **Other ways in.** The MCP `codemode` tool, the HTTP API
  (`app/routes/api/backoffice-codemode.ts`), page builds, and workflows run code through the same
  `runBackofficeCodemode` path, without the agent loop around it.

## 2. A run starts in the scope's Codemode object

```mermaid
sequenceDiagram
  autonumber
  participant T as codemode tool (PI object)
  participant X as runBackofficeCodemode
  participant CO as Codemode object (scope)
  participant DB as run and tool_call tables
  participant EX as Executor

  T->>X: code, dependencies, tool context
  X->>X: preload saved modules imported from /workspace and /static
  X->>X: build providers (the tool functions), wrap them as the run host
  X->>CO: execute(activation, actors, host as RPC stubs)
  CO->>DB: startRun
  CO->>CO: take one of the scope's 10 run slots (wait if all taken)
  CO->>CO: wrap the host to record every tool call
  CO->>EX: execute the activation
  EX-->>CO: completion
  CO->>DB: finishRun (billing hook, failed runs become a codemode event)
  CO-->>X: completion
```

- Only the **tool names** go to the sandbox. The tool implementations stay in the caller's isolate
  (the PI object, for the assistant), and the sandbox reaches them through RPC stubs.
- A run started from inside a tool call, such as `js.run`, borrows its parent's slot, so nested runs
  can't deadlock a scope.
- Runs and tool calls are kept for 7 days (`app/fragno/codemode/codemode-fragment.ts`).

## 3. Compiling and sandboxing

```mermaid
flowchart TD
  EX["Executor"] --> ENV{"Runtime"}
  ENV -- "Cloudflare" --> SB["Service binding CODEMODE_EXECUTOR<br/>to cf-sandbox-bridge"]
  ENV -- "Node dev server" --> WS["WebSocket (Cap'n Web)<br/>to the same bridge"]
  ENV -- "In-process tests" --> VM["node:vm Worker Loader"]
  SB --> B
  WS --> B
  B["Bridge: restrict providers to the advertised tools"] --> CP["Compile: code + saved modules (max 1 MiB)<br/>+ generated entrypoint, npm dependencies installed<br/>bundle max 32 MiB, 60 s"]
  CP --> LD["Load a fresh Dynamic Worker<br/>globalOutbound null (no network)<br/>5 s CPU, 1000 subrequests"]
  LD --> RUN["Guest evaluates the code<br/>console captured, 30 s default timer<br/>125 s wall time at most"]
```

The generated guest wraps the code as an expression, calls it if it's a function, and races it
against its timeout. It captures `console` output, at most 20,000 lines and 1.5 MiB, and returns
`{ ok, result | error, logs, workflowDefinition }`. Limits live in
`packages/codemode/src/codemode-limits.ts`.

## 4. Tool calls travel back to Backoffice

The guest has no network, so every effect is a tool call that travels back through the hosts:

```mermaid
sequenceDiagram
  autonumber
  participant G as Guest code
  participant B as Bridge
  participant CO as Codemode object
  participant H as Run host (PI object)
  participant RT as Runtime tool
  participant K as Kernel
  participant S as Scope object (e.g. UPLOAD)
  participant UI as Assistant UI

  G->>B: state.readFile(path) (provider proxy)
  B->>B: only advertised tools pass
  B->>CO: call
  CO->>CO: record the call as started
  CO-->>UI: live progress (recent calls, activity labels)
  CO->>H: call (revocable, refused once the run ends)
  H->>RT: ToolDispatcher, registered names only
  RT->>RT: validate input (zod)
  RT->>K: assertAuthorized(principal and every delegate)
  RT->>S: kernel.scoped(...) RPC
  S-->>RT: value
  RT->>RT: validate output
  RT-->>CO: status ok with value, or status error with encoded error
  CO->>CO: record the call as settled (summaries ≤ 500 chars, redacted tools as [redacted])
  CO-->>G: value, or the proxy throws the error
```

- Tools are defined once as `BackofficeRuntimeToolFamily` tools
  (`app/fragno/runtime-tools/families/`): input and output schemas, required permissions, the
  resource they act on, and an activity label for the UI.
- `context.org(id).project(p).namespace.tool()` calls a tool in another scope. The context for that
  scope is built and authorized there.
- When the run ends, the host is closed. Stubs the guest still holds stop working.

## 5. The result becomes the model's next input

```mermaid
flowchart TD
  C["Completion: result, error, logs, tool calls, runId"] --> WF{"Returned an inline<br/>defineWorkflow?"}
  WF -- yes --> SCH["Schedule it (replies to the agent when done)<br/>result becomes { instanceId }"]
  WF -- no --> FMT
  SCH --> FMT["Format: log lines, then the error with diagnostics,<br/>or the result as text or JSON"]
  FMT --> FIT{"Fits 50 KB and 2000 lines?"}
  FIT -- yes --> OUT
  FIT -- no --> SAVE["Save the full text to<br/>/workspace/.pi/AGENT/outputs/TASK.txt<br/>keep the head, the tail and the path"] --> OUT
  OUT["Tool result: output (text and viewed images), isError<br/>details for the UI: runId, calls, logs, code"] --> PR["pi-durable commits pi.tool-result"]
  PR --> NEXT["Next generation: the model reads it"]
```

- Failures come back as error results, not thrown exceptions, so the model still gets the run ID and
  the diagnostics.
- `details` is for the UI only. The model sees only `output`.
- `console` output isn't streamed. It arrives with the completion, while the UI already shows the
  tool calls live.

## Durability

- **A code run is not durable.** It can't suspend, and it isn't retried. If the PI object restarts
  mid-run, pi-durable gives the model an "interrupted" error for that tool call instead of running
  the code again (`replay: "unsafe"`), because the code may already have changed something.
- **The agent is durable.** pi-durable checkpoints the turn, and the PI object's alarm resumes it
  after a restart.
- **Long-running or waiting work goes in workflows.** Code that returns `defineWorkflow(...)` is
  scheduled as a workflow. Each tick of a workflow is a new Codemode run, and its steps (`step.do`,
  `sleep`, `waitForEvent`) are checkpointed outside the sandbox. When the workflow finishes, it
  notifies the agent, which starts a later turn.

## Components

| Component               | Where                                                            | Responsibility                                       |
| ----------------------- | ---------------------------------------------------------------- | ---------------------------------------------------- |
| PI object               | `workers/pi-object.ts`                                           | Admits turns, runs the agent harness, alarms         |
| Agent harness           | `app/fragno/pi/agent/pi-agent-harness.ts`                        | Tools and models, authorizes every model request     |
| Turn context            | `app/fragno/pi/agent/backoffice-agent-context.ts`                | Who the turn acts as, its tools, its Codemode runner |
| `codemode` tool         | `app/fragno/pi/extensions/backoffice/codemode-tool.ts`           | The model's tool, builds the result                  |
| Output fitting          | `app/fragno/pi/extensions/backoffice/codemode-output.ts`         | 50 KB / 2000-line cap, saves the overflow            |
| `runBackofficeCodemode` | `app/fragno/codemode/execute.ts`                                 | Saved modules, providers, scoped calls               |
| Run host                | `app/fragno/codemode/codemode-object-execute.ts`                 | Wraps tools as the run host, calls the object        |
| Codemode object         | `workers/codemode-object.ts`                                     | Run and call records, slots, executor                |
| Run storage             | `app/fragno/codemode/codemode-fragment.ts`                       | `run` and `tool_call` tables, retention, hooks       |
| Sandbox bridge          | `apps/cf-sandbox-bridge`                                         | Compiles and runs guests                             |
| Activation executor     | `packages/codemode/src/execution/execute-codemode-activation.ts` | Limits, compile, run, completion                     |
| Guest                   | `packages/codemode/src/guest/`                                   | Isolate, provider proxies, console capture           |
| Host capabilities       | `packages/codemode/src/host/`                                    | Revocable dispatch, tool allowlist, call observing   |
| Runtime tools           | `app/fragno/runtime-tools/`                                      | Validate, authorize, execute each tool               |
| Kernel                  | `app/backoffice-runtime/kernel.ts`                               | Principal-and-delegate permission checks             |
