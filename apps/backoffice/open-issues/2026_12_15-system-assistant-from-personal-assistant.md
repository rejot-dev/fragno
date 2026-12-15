# Asking the system assistant from the personal assistant

Status: Open Date: 2026-12-15

## Summary

The agent drawer always holds the person's own assistant, which works in their personal scope and
reaches organizations, projects, and app workspaces through codemode's context handles. It cannot
reach the system scope, so administrators cannot ask it for administrative work, such as creating an
organization, from the drawer.

Rather than giving the personal assistant the administrative tools, let it _ask the system scope's
assistant_. The personal assistant gets a handle on the system scope that exposes only the `pi`
tools for prompting an agent and reading its answer; the system assistant does the administrative
work in its own conversation, with the administrator's authority, and replies when it is done.

## Status

Steps 1 to 3 are done; the safeguards of step 4 are not.

- `context.system()` exists, reaches only `pi.submitPrompt` and `pi.getPrompt`
  (`CODEMODE_SYSTEM_HANDLE_TOOLS` in `app/fragno/runtime-tools/reference.ts`), and only for a user
  whose credential is not restricted to a scope (`assertScopedContextHandle` in
  `app/backoffice-runtime/kernel.ts`); administrators pass the system scope's permissions, anyone
  else is refused. `pi-object.backoffice.scenario.test.ts` covers an administrator's assistant
  asking the system assistant and hearing back, the administrative tools staying out of reach, and a
  non-administrator being refused.
- SYSTEM.md tells the assistant to ask the system assistant for administrative work, and messages
  written on the administration pages name `context.system()` as the scope the user has open.
- **Own messages cannot be told apart yet.** A turn records its actors, not what started it, and the
  actors of a turn answering the person's message and of a turn handling a notification are the
  same: initiator `backoffice/interactive`, principal the user, delegation the assistant. Limiting
  `context.system()` to the person's own messages needs the turn to record whether a person's prompt
  or a notification started it, and codemode to receive that.
- Confirmation forms for the system assistant's changes are not built.
- **Accepted for now (2026-12-15).** Without these safeguards, content that steers an
  administrator's assistant can also steer what it asks the system assistant. This is the risk every
  assistant already carries for its user's own authority, with a wider reach for administrators; it
  is accepted while administrators are few, and the safeguards wait until that changes.

## Today

- **The system scope has an assistant.** On a local server, `pi.listAgents` in the system scope
  lists the built-in `assistant` (steward `backoffice`, permissions `*`).
- **Agents already prompt agents in other scopes.** `pi.submitPrompt` works across scopes, and with
  `notifyWhenDone` the prompted turn's end reaches the caller as a notification (`replyTo`, see
  [Notifications](../app/fragno/pi/README.md#notifications)). The prompted turn "runs with the
  caller's current permissions, narrowed by the agent's definition", so an administrator's request
  runs as that administrator in the system scope.
- **No handle reaches the system scope.** Codemode's scoped calls name `current`, `org`, `user`,
  `app`, or `project` (`codemodeToolCallScopeSchema` in
  `packages/codemode/src/host/codemode-host-capabilities.ts`), and the guest's `context` builds
  handles for those only (`packages/codemode/src/guest/codemode-guest-api-source.ts`).
- **The kernel refuses it.** `assertScopedContextAccess` (`app/backoffice-runtime/kernel.ts`) lets a
  user's execution reach organizations and their own personal scopes; the system scope has no root
  owner, so a user reaching it falls through to "cannot access the requested Backoffice context".

## Proposal

1. **`context.system()` in codemode.** Add `{ kind: "system" }` to the scoped call schema, a
   `system()` handle to the guest's `context`, and its declarations
   (`app/fragno/codemode/codemode-type-files.ts`, `app/fragno/runtime-tools/reference.ts`). The
   handle has no children: the system scope owns no projects or app workspaces.
2. **Only the `pi` tools on it.** `codemodeCallScope` (`app/fragno/codemode/execute.ts`) maps the
   handle to the system scope, and `callScopedTool` refuses every tool on it except
   `pi.submitPrompt` and `pi.getPrompt`, before the kernel is asked; the notification of the
   prompt's end says when to read the answer, so the agent never polls. The personal assistant never
   holds an administrative tool, and the system scope's other providers stay out of its reach.
3. **The kernel lets a user ask.** `assertScopedContextAccess` lets a user principal target the
   system scope, as it lets them target any organization: each tool then resolves the user's role
   there, and `resolveBackofficeUserAuthorityRole` grants the system scope only to `admin` users, so
   a non-administrator's `pi.submitPrompt` is refused by its `pi.modify` permission. A credential
   restricted to a scope stays refused, since that check runs first.
4. **The assistant knows when to ask.** SYSTEM.md: administrative work, such as organizations,
   users, apps, and access codes, belongs to the system assistant; an administrator's assistant asks
   it with
   `context.system().pi.submitPrompt({ agentName: "assistant", content, notifyWhenDone: true })` and
   tells the person what it answered. For anyone else, it says that only administrators can do this.
5. **The page's scope names it.** The drawer's page-scope hint gets `context.system()` as the system
   scope's handle (`contextHandle` in `app/routes/backoffice/agents/assistant-request.ts`), so
   messages written on the admin pages point the assistant at the system assistant.

## Safety

Delegating does not narrow what an administrator's assistant can cause: whatever steers it can also
steer what it asks the system assistant. The personal assistant acts on more than what the person
types: notifications, route events, and workflows it defined run turns too, and their content can be
untrusted, such as webhook bodies, email, or a run's output. The safeguards therefore belong to the
system assistant, which does the work:

- **Only for the person's own messages.** The system assistant acts on a prompt only when its
  provenance traces back to a message the administrator wrote, not to a notification, a route, or a
  workflow. The queue item keeps the sender's `actors` and `scopeRestriction`; what it lacks is
  whether the asking turn was the person's own, which the asking agent's turn would have to pass on.
- **Confirmation for changes.** Reads run at once; a change waits for the administrator's approval
  in a form, a run the system assistant shows. The drawer already draws runs of other scopes as
  cards, so the form would appear there: the replica routes accept the system scope for
  administrators, which still needs checking for the drawer's replica of it.
- **A narrow definition.** The system assistant's own permissions can be limited, through its
  definition, to the administrative tools it needs.
- **An audit trail.** The work happens in the system assistant's conversation, which administrators
  read on the admin pages, and every codemode call is recorded with its run.

## Steps

1. Codemode: the `system` scope kind, the guest handle, and declarations.
2. Backoffice: `codemodeCallScope`, the `pi`-only restriction in `callScopedTool`, and the kernel's
   allowance, with a scenario: an administrator's assistant prompts the system assistant and is
   notified of its answer; a non-administrator's is refused; a call to any other tool on the handle
   is refused.
3. SYSTEM.md and the page-scope handle, then `pnpm backoffice:context`.
4. Safeguards: confirmation forms for the system assistant's changes, and passing on whether a
   prompt comes from the person's own message, each with a scenario.
5. Check in a browser that the system assistant's form shows as a card in the drawer and can be
   submitted from it.

## Open questions

- Should the personal assistant prompt the system assistant only when the person asks in so many
  words, or whenever a request needs it?
- Does the confirmation form belong to every change, or only to changes that cannot be undone, such
  as removing a member?
- Should the system assistant's answers show in the drawer as a completion line, as runs do, or only
  in what the personal assistant writes?
