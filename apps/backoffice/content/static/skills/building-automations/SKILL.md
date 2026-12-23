---
name: building-automations
description:
  "Automate persistent Backoffice behavior from events or schedules. Use when the user explicitly
  asks to create or change an automation, event-triggered route, scheduled route, or saved workflow
  that should run later, when a page or automation needs a connected service's data kept current,
  when work runs once per thing, such as triaging each incident, or when the user asks why an
  automation did not act on an event or to retry one that failed."
---

# Building Automations

Treat every automation as a route with one **trigger → action**. Event triggers select catalog
events; scheduled triggers own their cadence. The action starts or signals a saved workflow,
reclassifies the event, or forwards it to another scope.

## Required process

1. Read the live declarations before editing:
   - "/static/codemode/providers/events.d.ts" for event definitions and stored delivery inspection;
   - "/static/codemode/providers/router.d.ts" for route schemas and actions;
   - "/static/codemode/workflow-authoring.d.ts" when saving a workflow.

   Then inspect the event descriptor and existing artifacts:

   ```js
   async () => {
     const catalog = await events.catalogList();
     const eventDescriptor = await events.catalogGet({
       source: "telegram",
       eventType: "message.received",
     });
     const routes = await router.list();
     const workflowFiles = await state.glob({
       pattern: "/workspace/automations/**/*.workflow.js",
     });
     return { catalog, eventDescriptor, routes, workflowFiles };
   };
   ```

   **Complete when** the exact catalog `source` and `eventType`, relevant existing routes and
   workflow files are known.

2. Choose the smallest topology that satisfies the request:
   - External or product event: route with an `event` trigger.
   - Time-based trigger: route with a `schedule` trigger. Each occurrence fires the route once, so a
     scheduled `start_workflow` starts a new run per occurrence that does that occurrence's work,
     and a failed run leaves the next occurrence unaffected.
   - A connected service's data kept current, such as for a page: a **feed**, a scheduled
     `start_workflow` whose run fires an event per changed record. Read
     `/static/skills/building-automations/references/syncing-external-data.md`.
   - New work: `start_workflow`.
   - Work that lasts while a thing is open, such as triaging each incident: a **keyed run**, a
     `start_workflow` whose instance ID names the thing. Read
     `/static/skills/building-automations/references/keyed-runs.md`.
   - Resume waiting work: `send_workflow_event`.
   - Domain event classification: `reclassify_event`.
   - Cross-scope delivery: `forward_event`.
   - Tell an agent: `notify_agent`.

   For reclassification, forwarding, or agent notifications, read
   `/static/skills/building-automations/references/event-routing.md` before choosing the
   destination, matcher, projection, or scope template.

   Use stable, namespaced ids. For `start_workflow`, make `workflowScriptPath` point to a saved file
   whose default export is its one statically named workflow: `export default defineWorkflow(...)`.
   Backoffice validates the authored name from the file and keeps workflow-host routing internal.
   **Complete when** every trigger, action, file path, and instance-id template has one unambiguous
   value.

3. Check prerequisites. For each external service the automation will call, find its connection with
   `integrations.list` and inspect it with `integrations.get({ connectionId })`. Set up what is
   missing with `/static/skills/configuring-integrations/SKILL.md`, collecting the values from the
   user. **Complete when** every service the automation will call has a configured connection or the
   user has been told exactly what remains missing.

4. Create the required artifacts in dependency order: destination event definitions or saved
   workflows, then routes. Make a type whose events are about things, such as orders, incidents, or
   records a feed syncs, a **keyed type**, so pages, sites, and later runs read each thing as it is
   now. Read `/static/skills/building-automations/references/event-state.md` before creating one,
   changing its key path, or deleting its state.

   Save workflow implementations in `/workspace/automations/` with a `.workflow.js` suffix. A saved
   workflow is a module: it imports saved modules, such as integration clients, with static `import`
   statements, and `js.check` checks it as the runner loads it. When changing a saved workflow or
   its imports, read **Changing a saved workflow** in `/static/skills/workflows/SKILL.md` before
   testing or switching its routes.

   Record what a workflow learns as values: its step results and the events it emits hold numbers as
   numbers, times as milliseconds since the epoch, and statuses as codes, such as
   `{ amountCents: -125000, currency: "USD", status: "PROCESSED" }`. Pages and agents that read them
   choose the labels, colors, and formatting, so the record leaves out display text such as
   `"-$1,250.00"` or a tone.

   ```js
   async () => {
     const path = "/workspace/automations/telegram-hello.workflow.js";
     await state.writeFile({
       path,
       content: `export default defineWorkflow(
   { name: "telegram-hello" },
   async (event, step) => {
    return await step.do("capture-event", async () => {
      return { receivedEventId: event.id };
    });
   },
   );
   `,
     });
     return { path };
   };
   ```

   ### Grants

   Choose authority from the workflow's user source:
   - `delegated-user`: the triggering event already carries an internal user principal. In a
     personal scope, a scheduled route may use `delegated-user` with an explicit grant array to act
     for the scope's owner. Scheduled routes cannot use `"inherit"`, and events reclassified or
     forwarded from a schedule carry no user.
   - `linked-user`: resolve the external initiator's active user binding.

   For either user-backed mode, use `grants: "inherit"` when the workflow should retain the user's
   current permissions. The route remains a delegate, while role changes, bans, membership removal,
   and route disablement still apply. Only someone acting without narrower limits may save an
   `"inherit"` route: an agent whose definition limits it, or a workflow whose route grants less
   than everything, must save explicit grants instead. Use an explicit canonical grant array only
   when the route must narrow the user's authority.

   `organization-automation` acts with the route's grants in the route's own scope and, from an
   organization, in its projects. For work in another scope, forward an event to a route there that
   establishes its own authority; share files explicitly when needed. The grants of the routes that
   caused its event do not limit it. An agent that caused the event limits it to the permissions the
   agent's definition grants, and so does an installed app that caused it while acting for a user.
   An app acting as itself does not, so a route acting on its events may do what the app may not.
   Give the automation the explicit canonical permissions used by its runtime tools; actions on
   Telegram and Resend need only `integrations.execute`.

   A route grants `integrations.execute` on the connections its workflow executes on, each named
   with its scope as a `context` handle reaches it: `{ kind: "current" }` for the route's own,
   `{ kind: "org", orgId }`, `{ kind: "user", userId }`, or `{ kind: "project", projectId }`. A call
   to any other connection is denied with the connections the route does grant. Creating or updating
   an explicit grant array requires the configuring execution to hold every requested grant, and
   execute on every granted connection. **Complete when** every protected operation has an
   identified target scope and authority valid in that scope, with either inherited user permissions
   or the smallest explicit grant set, which names every connection the workflow executes on.

   Start a run per occurrence on a schedule, with an explicit IANA time zone:

   ```js
   async () =>
     await router.create({
       id: "daily-digest",
       name: "Daily digest",
       trigger: {
         kind: "schedule",
         cadence: {
           kind: "cron",
           expression: "0 9 * * 1-5",
           timeZone: "America/New_York",
         },
       },
       action: {
         kind: "start_workflow",
         authority: {
           kind: "organization-automation",
           grants: [
             {
               namespace: "integrations",
               permission: "execute",
               connections: [{ scope: { kind: "current" }, connectionId: "backoffice#telegram" }],
             },
           ],
         },
         workflowScriptPath: "/workspace/automations/daily-digest.workflow.js",
         instanceIdTemplate: "daily-digest-${event.id}",
       },
     });
   ```

   What the next run needs, this one fires as an event, as step 5 describes. Signal one long-lived
   run with `send_workflow_event` only when the run itself waits for the occurrence, such as a
   reminder inside an approval; once that run ends or errors, the signals have nothing to resume.

   Create event-triggered routes with the `router` provider:

   ```js
   async () => {
     return await router.create({
       id: "telegram-hello",
       name: "Telegram hello",
       trigger: {
         kind: "event",
         source: "telegram",
         eventType: "message.received",
         matcher: { path: "$.payload.text", op: "startsWith", value: "/hello" },
       },
       priority: 1000,
       action: {
         kind: "start_workflow",
         authority: { kind: "linked-user", grants: "inherit" },
         workflowScriptPath: "/workspace/automations/telegram-hello.workflow.js",
         instanceIdTemplate: "telegram-hello-${event.id}",
       },
     });
   };
   ```

   For `send_workflow_event`, identify the durable run only by its instance ID. Use
   `{ kind: "instance_id", template }` when the event can render the workflow instance id directly.
   Use `{ kind: "stored_instance_id", keyTemplate }` when a prior run stored the instance id under a
   rendered key with `store.set`. **Complete when** every required artifact has been created or
   updated successfully.

5. Keep what outlasts a run in **events**. Fire each thing the work remembers, such as an open
   incident or the last invoice handled, as an event of a keyed type, and read it back from event
   state. One event per thing keeps each small: only the thing that changed is saved and synced
   again. How a workflow last went needs no event, as pages read it from `runs`. **Complete when**
   every value a later run or a page reads comes from event state, `runs`, or a file.

6. Verify in one `codemode` call: re-read the route with `router.get({ id })` and run
   `integrations.verify({ connectionId })` for each connection it calls. When running the action
   once more is acceptable, exercise a scheduled route with `router.triggerNow({ id })`, then read
   the event's routing with `events.get` and the run its outcome names with `workflow.getInstance`,
   polling both until they settle:

   ```js
   async () => {
     const id = "daily-digest";
     const wait = () => new Promise((resolve) => setTimeout(resolve, 1000));
     const route = await router.get({ id });
     const triggered = await router.triggerNow({ id });
     let routed = null;
     for (let attempt = 0; triggered && attempt < 10; attempt++) {
       const routing = (await events.get({ id: triggered.eventId }))?.routing;
       routed =
         routing?.status === "matched"
           ? (routing.routes.find((matched) => matched.routeId === id) ?? null)
           : null;
       if (routed && routed.status !== "pending") break;
       await wait();
     }
     let run = null;
     if (routed?.status === "completed" && routed.outcome.kind === "workflow_started") {
       for (let attempt = 0; attempt < 10; attempt++) {
         run = await workflow.getInstance({ instanceId: routed.outcome.instanceId });
         if (!["active", "waiting"].includes(run.details.status)) break;
         await wait();
       }
     }
     return { route, triggered, routed, run };
   };
   ```

   For event-triggered routes and the other outcomes, read
   `/static/skills/building-automations/references/event-routing.md` and use `events.list` /
   `events.get` to correlate the triggering event with the route's downstream outcome. **Complete
   only when** the route trigger, action, workflow name, file path, and connection status line up,
   and any exercised delivery has matching ingestion and downstream evidence. If no delivery was
   exercised, report configuration as verified and runtime execution as unverified.

## Diagnose a route that did not act

When an automation did not do what it should for an event, or the user asks what is failing, read
`/static/skills/building-automations/references/event-routing.md`, then:

1. Find the route. `events.routesList({ status: "failed" })` lists the routes that failed for good
   and `status: "retrying"` those still retrying, newest match first, each as `{ eventId, route }`;
   keep the entries whose `route.routeId` is the route in question. Starting from a known event,
   read its `routing` with `events.get({ id })`, or page `events.list`, which carries it too.
2. Fix the cause `route.error` names, such as a permission missing from the route's grants, a
   workflow run that does not exist, or an agent that was never prompted.
3. Retry a `failed` route with `events.routesRetry({ eventId, routeId: route.routeId })`, which
   needs `router.modify`, then read `events.get({ id: eventId })` for its outcome.

**Complete when** each route the event matched is accounted for by its retrieved status and outcome,
or by the exact error still blocking it.

To act whenever a route fails for good, such as notifying an agent, route the `automations`
`route.failed` event; the reference describes its payload.

Legacy `router.cm.js` files are outside this topology. Database-backed router rules are the routing
source of truth; saved workflow files contain the behavior.
