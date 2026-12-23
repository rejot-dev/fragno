---
name: pi-agents
description: >
  Define, change, and prompt Pi agents: named instructions and permissions with one ongoing
  conversation each, and their one-task subagents. Load when creating, editing, or deleting an
  agent, choosing which agent should do work, delegating work to subagents, or reading what an agent
  or subagent did before.
---

# Pi agents

An agent is a definition in its scope: its instructions are extra system guidance and its
permissions narrow what its turns may do. Each agent keeps one ongoing conversation per scope,
compacted automatically, and runs one turn at a time. `assistant` is built in everywhere.

`assistant` is the only assistant: people write to it in Leyway. Every other agent takes work only
from agents and workflows, through `pi.submitPrompt`; people read its conversation but cannot write
to it. A category, such as `Finance`, lists the agent under it.

## Define an agent

```ts
await pi.createAgent({
  agentName: "triage",
  description: "Reviews workflow failures and proposes fixes.",
  model: null,
  thinkingLevel: "low",
  permissions: ["*"],
  instructions:
    "Investigate the failure you are given before changing anything. Report the cause and the fix.",
  category: "Operations",
});
```

- `agentName`: a lowercase letter, then lowercase letters, digits, or hyphens. Names are unique in a
  scope; `assistant` is taken.
- `description` tells people and other agents what the agent is for.
- `model` is `provider/modelId`, or null for the preferred available model. The created agent's
  `resolvedModel` names the model it runs, so you can tell whoever asked which one that is.
- `thinkingLevel` is how hard the agent reasons: `off`, `minimal`, `low`, `medium`, `high`, `xhigh`,
  or `max`; omitted is `low`. Higher efforts answer harder questions better but cost more and take
  longer. A model that lacks the effort runs the nearest one below it, or else its lowest.
- `permissions`: use `["*"]` unless you want to limit the agent. Each turn already runs with the
  prompter's permissions; these grants only narrow them, so `["*"]` narrows nothing. To limit the
  agent, list `namespace.*` or `namespace.permission` entries from the permission catalog. At least
  one grant is required. Prompting the agent requires the prompter's own `pi.modify`.
- `instructions` is Markdown added to the agent's system prompt, up to 32,768 characters; empty adds
  none.
- `skills` lists up to 16 more folders whose skills the agent is offered, such as a share's
  `/shared/<name>/skills`; omitted is none. Naming a folder trusts everyone who can write to it. See
  Skills below.
- `disabledSkills` lists built-in skills the agent is not offered, by their `SKILL.md` location,
  such as `/static/skills/<name>/SKILL.md`; omitted is none.
- `category` groups the agent, up to 48 characters; null or omitted lists it without one.
  `assistant` is not a category.
- An agent's `steward` says who may change it: `members` for agents defined this way, a `package`
  for agents a Marketplace package declares, as `/static/skills/marketplace-publishing/SKILL.md`
  shows, and `backoffice` for built-in agents.

Defining, updating, and deleting agents requires `pi.manage`. Invalid input is refused with the
reason, so nothing unusable is ever defined.

**Complete when** `pi.listAgents({})` lists the agent and a prompt to it is admitted.

## Change or remove an agent

`pi.updateAgent` takes the whole definition again, instructions included, and replaces it; the next
turn uses it. Read the current definition with `pi.getAgent` first so you only change what you mean
to. `pi.deleteAgent({ agentName })` removes the definition but keeps the conversation: defining the
name again resumes it. Only members' agents change this way: a package's agents change when the
package is installed again and go when it is uninstalled, and built-in agents never change.

## Skills

Every agent is offered `/static/skills`, except those its definition's `disabledSkills` names, the
`SKILL.md` files in the workspace's `skills` folders, and those in the folders its definition's
`skills` names. Of skills with the same name, the workspace's wins over a named folder's, which wins
over `/static`'s. `pi.listAgentSkills({ agentName })` lists every skill an agent finds, where it
found it, and whether it is offered, disabled, hidden, or replaced. A disabled skill is only left
out of the skills the agent is offered: it can still read the file. The built-in `assistant` cannot
disable skills; define an agent of your own that does, and prompt it. For a procedure only this
agent follows, write a skill with `disable-model-invocation: true` in its frontmatter, which no
agent is offered, and name its path in the instructions.

An agent is offered each skill's name and description as of its last reload, and reads the body from
the file when it uses the skill, so bodies are always current. A new skill, a changed name or
description, or a removed skill reaches the agent only after a reload:

- `pi.reloadAgent({ agentName })` reloads now, from the agent's next turn. It returns the skills the
  agent is offered and `problems`: files it could not read, skills another of the same name
  replaced, and named folders it could not find, such as a share accepted under another name.
- A compaction or a clear reloads the agent's skills too, and so does the first turn of a new agent,
  or of one whose definition changed.

After writing or changing a skill an agent should use, reload that agent, yourself included.

## How permissions work

A turn runs as whoever prompted it, with that principal's current permissions, narrowed by the
definition's `permissions`. A definition can only restrict: editing it never grants more than the
person or workflow prompting the agent already has. Changes to a definition apply from the next
turn.

Work a turn leaves behind that carries the agent stays narrowed by the agent's current definition:
workflows the turn starts, and what routes do with events it fires. Narrowing the definition narrows
that work too; deleting the agent leaves it nothing.

Routes and schedules a turn saves don't carry the agent. Saving one may grant only what the
definition grants at that moment, and a route that inherits a person's permissions needs a
definition that grants everything. Once saved, a route acts with its own grants: narrowing the
definition or deleting the agent doesn't change it. Edit or delete the route for that.

## Subagents

A subagent is a one-task conversation of an agent, under the agent's definition: it sees only its
task, answers it beside the agent's own conversation, and ends. Start one with
`pi.submitPrompt({ agentName, content, subagent: true })`, for an agent or yourself, with a
self-contained `content`, such as one task per document. Four run at once per agent; more wait for a
slot. Then get their answers one of two ways, not both:

- **In this turn:** call the `awaitSubagents` tool with the request IDs `pi.submitPrompt` returned.
  It waits for subagents of yourself, also those still waiting for a slot, and returns each one's
  answer in the order given. Start them all first, then wait once.
- **Later:** pass `notifyWhenDone` to be notified as each one ends, and read its answer with
  `pi.getPrompt({ agentName, requestId })`.

A subagent's `requestId` names its transcript (see Transcripts), so it may hold only letters,
digits, `_`, `:`, and `-`, and not be only a number; leave it out to get one that sorts by time.

Subagents cannot wait for subagents. Prompt a named agent without `subagent` instead when the work
needs that agent's conversation.

## Prompt an agent

Use `pi.submitPrompt` with `agentName`; it returns once the prompt is queued. The prompt's `pi`
events report how it ended: `turn.completed`, `turn.failed`, `turn.aborted`, or `queue.dropped`,
each with the receipt's `requestId` in its subject. A workflow waits for them as
`/static/skills/workflows/SKILL.md` shows. An agent hears back by passing `notifyWhenDone: true`,
also to an agent of another scope through `context.org(...)` or `context.user(...)`: the event
arrives as a notification that starts a later turn of yours, so end your turn instead of polling.
You cannot be notified of prompts to yourself: check your own `agentName` and scope before asking
another agent, since `assistant` exists in every scope. Read the answer in the prompted agent's
scope with `pi.getPrompt({ agentName, requestId })`, which also says whether a prompt is `queued`,
`running`, `completed` with its `answer`, or `failed` with a reason, or null when the agent never
received it. Prompts wait in the agent's queue and run one turn each, in arrival order
(`whenBusy: "followUp"`, the default), under the agent's definition as it is when their turn starts.
`steer` joins the running turn at its next tool boundary only when the running turn has the same
authority; otherwise it is queued, and the receipt's `status` says `queued` instead of `steered`.
`reject` fails with `409 AGENT_BUSY` while the agent runs a turn or has queued work. Event
notifications wait in the same queue, and those from one sender share a turn. Aborting an agent
pauses its queue: queued work, including yours, waits until a person resumes it.

## Transcripts

Each agent's conversations are written to its scope's workspace as Markdown: what was said, the
input of each tool call, and what failed, without thinking or tool output.

- **Its own conversation:** `/workspace/agents/<agentName>/transcript/<yyyy-mm-dd>.md`, one file per
  UTC day, updated once the agent's work stops.
- **Each subagent:** `/workspace/agents/<agentName>/subagents/<requestId>.md`, written after it
  ends, or later while subagents started before it still run.

Long ones continue in `<yyyy-mm-dd>-2.md` or `<requestId>.2.md`, and so on. Every entry, with
thinking and tool output, is in a blob: `agents/<agentName>/transcript/<yyyy-mm-dd>.jsonl` once the
day is over, and `agents/<agentName>/subagents/<requestId>.jsonl`. Search the Markdown first, and
read a blob only for what it leaves out.

To find how a prompt ended, use `pi.getPrompt` instead: its transcript may not be written yet.
