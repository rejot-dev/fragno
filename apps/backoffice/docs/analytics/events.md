# Analytics events

Every event Backoffice sends to PostHog, what it means, and where it is sent from. The
[README](../../README.md#posthog-cloudflare-only) covers configuration, redaction, and delivery.
[Funnels](funnels.md) describes the journeys these events are read as.

Only a Cloudflare deployment sends events. Events are sent for everyone, by the browser and by the
server alike, whenever the deployment has a project token. Only session recordings, and PostHog
storing its identifier in the browser, wait for the person's consent.

## Who an event belongs to

| Sender                 | `source` property   | Distinct ID                                                               |
| ---------------------- | ------------------- | ------------------------------------------------------------------------- |
| Browser                | none                | The user ID, set by `identify` after sign-in                              |
| Worker, per request    | `cloudflare-worker` | The user ID, or the request ID without a credential                       |
| Durable Objects        | `cloudflare-object` | The person who acted, or `object:<scope>` for work nobody did themselves  |
| Pi agent, per response | `cloudflare-pi`     | The person who prompted, or `pi-agent:<agent>` for a turn nobody prompted |

Every event that can says who did the work and where:

- **`user_id`** is the person who did it themselves: sent a prompt, changed something in the app, or
  started a workflow or a script. The event is sent under their ID and counts as their activity.
- **`owner_user_id`** is set instead when the work ran on its own, such as a scheduled automation.
  It is the person who created the automation's route. The event is sent under the object's or the
  agent's ID, so a schedule does not make its creator look active. For a package's route that is
  whoever installed the package. It is null when no person set the work up, such as a workflow we
  ship, or when the route was deleted; `automation_source` says which.
- **`triggered_by`** is `person` or `automation`, on Durable Object and Pi events, to tell the two
  apart. `user_id` and `owner_user_id` are never both set.
- **`automation_source`** says what set automated work off; it is null for a person's work.

  | Value           | What set the work off                                              |
  | --------------- | ------------------------------------------------------------------ |
  | `route`         | A route the scope's members maintain, such as a schedule           |
  | `package`       | A route an installed Marketplace package maintains                 |
  | `app`           | A route an installed app wrote                                     |
  | `product`       | Leyway itself, such as a workflow we ship or the system's own work |
  | `deleted_route` | A route that is gone, so nothing more is known about it            |
  | `unknown`       | Anything else, such as a service that names no route               |

- **`scope`, `scope_kind`, `organization_id`, `project_id`, `app_id`** say where: the scope's path
  and kind, the organization it belongs to, the project it is, and the app it is or belongs to. Each
  is null when the scope has none.

Work is a person's when it runs for them, with their authority. Work that runs as a route's own
identity is the automation's, whoever's event set it off.

A server event whose distinct ID is a user is processed for that person's profile, so it carries
their person properties and shares a person with their browser events. Events sent under a request
ID, an agent ID, or an object ID set `$process_person_profile: false`: nobody is behind those IDs,
and processing them would create a profile for each.

## Browser events

Sent by `posthog-js` from `app.leyway.com` and `leyway.com`.

### Product events

Each is captured when the person acts, before the server answers, so it records an attempt.

| Event                              | When                                              | Properties                            | Source                                                |
| ---------------------------------- | ------------------------------------------------- | ------------------------------------- | ----------------------------------------------------- |
| `agent_message_sent`               | Someone submits a message to an agent             | `agent_name`, `agent_running`         | `app/routes/backoffice/agents/agent-conversation.tsx` |
| `agent_compaction_requested`       | Someone asks an agent to compact its conversation | `agent_name`, `has_instructions`      | `app/routes/backoffice/agents/agent-conversation.tsx` |
| `agent_context_reset_requested`    | Someone clears an agent's context                 | `agent_name`                          | `app/routes/backoffice/agents/agent-conversation.tsx` |
| `marketplace_installation_started` | Someone submits a marketplace listing's install   | `listing_id`, `version`, `scope_kind` | `app/routes/backoffice/marketplace/detail.tsx`        |
| `organization_invitation_sent`     | An invitation to an organization was created      | `organization_id`, `role_count`       | `app/routes/backoffice/organization-invites.tsx`      |
| `organization_member_role_updated` | A member's roles were changed                     | `organization_id`, `role_count`       | `app/routes/backoffice/organization-members.tsx`      |
| `organization_member_removed`      | A member was removed from an organization         | `organization_id`                     | `app/routes/backoffice/organization-members.tsx`      |

The three organization events are captured after the request succeeds, unlike the others.

### Events the SDK sends on its own

| Event          | When                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------- |
| `$pageview`    | A page loads or the route changes                                                                 |
| `$pageleave`   | Someone leaves a page                                                                             |
| `$autocapture` | A click, input change, or form submit. Text and element attributes are masked                     |
| `$rageclick`   | Rapid repeated clicks in one place                                                                |
| `$identify`    | `identify` ties the browser to the user ID after sign-in (`app/layouts/backoffice-layout-ui.tsx`) |
| `$set`         | `identify` is called again with changed `email`, `name`, or `role`                                |
| `$opt_in`      | Analytics is allowed again after it was refused (`app/entry.client.tsx`)                          |
| `$exception`   | An unhandled error or rejection, or a route error reported with its `route_pattern`               |

Session recordings are sent too, for people who allowed them, with all text and inputs masked and
media blocked. They are recordings, not events.

## Landing site events

The landing site, `apps/leyway-site`, reports to the same project from `leyway.com`. It sends the
SDK's own events for every visitor, cookieless until they accept, and one of its own:

| Event                  | When                                                                                                                          | Source                               |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `sign_up_link_clicked` | A visitor clicks a link to the app's sign-up page, `/backoffice/sign-up`. The link then carries the visit's source to the app | `apps/leyway-site/app/analytics.tsx` |

Backoffice also serves `leyway.com/backoffice`, so a report on the landing site leaves out paths
that start with `/backoffice`.

## Server events

### Requests

| Event                          | When                                   | Properties                                                                                                                                                                                         | Source           |
| ------------------------------ | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `backoffice_request_completed` | Every request the public Worker serves | `request_id`, `user_id`, `route`, `scope`, `scope_kind`, `organization_id`, `organization_slug`, `project_id`, `app_id`, `http_method`, `status_code`, `handler_duration_ms`, `aborted`, `release` | `workers/app.ts` |

This is nearly all of the project's volume. `user_id` is null when the request carried no verified
credential.

### Product events

Sent by `captureBackofficeServerEvent` (`app/posthog.server.ts`) after the operation succeeded, with
the user ID from the request's verified authority. Each carries `request_id`, `user_id`, and the
scope properties of the scope the work happens in. That is not always the scope of the page: a
prompt to a personal assistant from a project's page happens in the personal scope. Admission means
the work was accepted, not that it finished.

| Event                            | When                                                                   | Properties                                                        | Source                                         |
| -------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------- |
| `agent_prompt_admitted`          | An agent accepted a prompt                                             | `agent_name`, `prompt_request_id`, `when_busy`                    | `app/routes/backoffice/agents/data.ts`         |
| `agent_compaction_admitted`      | An agent accepted a compaction                                         | `agent_name`, `task_id`, `has_instructions`                       | `app/routes/backoffice/agents/data.ts`         |
| `agent_context_reset`            | An agent's context was cleared                                         | `agent_name`                                                      | `app/routes/backoffice/agents/data.ts`         |
| `agent_abort_completed`          | A running agent was stopped                                            | `agent_name`                                                      | `app/routes/backoffice/agents/data.ts`         |
| `marketplace_ingestion_admitted` | A marketplace listing's installation was accepted                      | `listing_id`, `version`, `marketplace_kind`                       | `app/routes/backoffice/marketplace/detail.tsx` |
| `onboarding_question_shown`      | Onboarding shows a person a question; sent again when the page reloads | `question`                                                        | `app/routes/backoffice/onboarding.tsx`         |
| `onboarding_question_answered`   | A person answered an onboarding question                               | `question`, `usage`, `jurisdiction`, `session_recordings_consent` | `app/routes/backoffice/onboarding.tsx`         |

Each pairs with a browser event: `agent_message_sent` with `agent_prompt_admitted`,
`agent_compaction_requested` with `agent_compaction_admitted`, `agent_context_reset_requested` with
`agent_context_reset`, and `marketplace_installation_started` with `marketplace_ingestion_admitted`.
The gap between a pair is the attempts that failed.

The onboarding events have no browser pair and no scope: onboarding comes before the person has a
workspace, so `scope_kind` is `unaddressed`. `question` is `administration`, `usage`,
`jurisdiction`, `organization-name`, `agency-name`, `client-name` or `more-clients`. Only choices
between fixed options are sent, each on its own question and null on the others: `usage` is
`personal`, `organization` or `agency`, and `jurisdiction` is where the person keeps their data, or
`anywhere` for no preference. `session_recordings_consent` is `granted` or `denied` on the answer
that carried the page's checkbox, which is the first one for someone who has not chosen, and null
afterwards. The names people type are never sent.

### Durable Object events

Sent from `workers/lib/cloudflare-posthog-telemetry.ts`, which turns the signals in
`app/backoffice-runtime/backoffice-telemetry.ts` into events. Each carries `object`, the scope
properties, and `release`. Workflow and Codemode events also carry `triggered_by`, `user_id`,
`owner_user_id`, and `automation_source`.

`sign_up_completed` comes from Auth's account hook, so it counts every way of signing up once. It
leaves out accounts an organization made for someone, who did not sign up. `sign_up_method` is
Better Auth's name for the way in, such as `email-password` or `oauth`. `referring_domain` and
`utm_source` say where the person came from, as the landing site's sign-up link carried it; both are
null for someone who reached the sign-up page another way. All three are null when Auth restarted
between creating the account and reporting it. The event counts a sign-up and names nobody: it has
no `user_id` and an ID of its own, so where someone came from is never kept on their account.

| Event                          | When                                                                                                                                                                  | Properties                                                                                                                  |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `workflow_instance_finished`   | A workflow run reached a final status                                                                                                                                 | `workflow_name`, `workflow_program`, `workflow_program_source`, `workflow_instance_id`, `workflow_run_generation`, `status` |
| `sign_up_completed`            | Someone made an account, by password, GitHub, or an app's sign-in. Sent under an ID of its own, without a person                                                      | `sign_up_method`, `referring_domain`, `utm_source`                                                                          |
| `onboarding_completed`         | A person finished onboarding, which opens Leyway to them. Sent once, under their user ID, with a person                                                               | `user_id`                                                                                                                   |
| `automation_route_created`     | An automation route was created, by a person, their agent, or an installation. Sent under the person's user ID when one made it. Routes Leyway seeds are not reported | `route_steward`, `trigger_kind`, `triggered_by`, `user_id`, `owner_user_id`, `automation_source`                            |
| `integration_set_up`           | Someone, or an agent acting for them, set a connection up. Sent under the person's user ID. Every setup is reported, also of a connection set up before               | `service`, `connection_kind`, `setup_status`, `triggered_by`, `user_id`, `owner_user_id`, `automation_source`               |
| `integration_connected`        | A connection someone set up became usable in the scope for the first time. Sent under the person's user ID in a personal workspace, and without a person elsewhere    | `service`, `connection_kind`, `user_id`                                                                                     |
| `access_code_redeemed`         | Someone redeemed an access code                                                                                                                                       | `access_code_id`, `access_code_label`                                                                                       |
| `usage_limit_reached`          | A scope used up a usage limit                                                                                                                                         | `period`, `meter`, `unit`, `limit_setting`, `limit_quantity`, `used_quantity`, `limit_display`, `used_display`              |
| `durable_hooks_lost_alarm`     | An object replaced a durable-hook alarm that never fired                                                                                                              | `lost_alarm_scheduled_at`                                                                                                   |
| `durable_hooks_stuck_requeued` | Durable hooks stuck past their timeout were queued again                                                                                                              | `hook_namespace`, `hook_names`, `hook_count`, `stuck_timeout_minutes`                                                       |

`route_steward` is `members` for a route a person or their agent wrote, `package` for one a
Marketplace installation brought, and `app` for one an app wrote. `trigger_kind` is how the route
starts, such as `event` or `schedule`.

`integration_set_up` is the person's act: it comes from the one setup operation the Connect page,
agents and the CLI share, so an agent setting a connection up for someone is reported as theirs.
`setup_status` is how far that got the connection: `ready`, `pending`, or `needs-authorization` when
the person still has to consent at the provider. Setups the connection refused or sent back for more
input are not reported. The configuration pages GitHub, Telegram and Resend have of their own do not
go through this operation and are not reported.

`integration_connected` is the connection's own report that it works, and names nobody in an
organization. It is sent once per connection: connecting it again after a disconnection is not
reported, and neither is Workers AI, which every scope has without anyone connecting it.
`connection_kind` is `api`, `webhook`, `mcp`, `connector` or `native`. `service` is the service for
Leyway's own connections, such as `telegram`, and the kind's namespace otherwise: the names people
give their connections are not sent. Nothing after a connection's source says who set it up, so
`user_id` is the owner of a personal workspace and null in an organization, a project or an app.

`workflow_program_source` says where a run's script comes from: `saved` for a file the scope keeps,
which the Workflows page lists once it ran; `inline` for an agent's own script, run once and never
saved; `static` for one Leyway ships. It is null for a workflow that runs no script.

### AI generations

| Event            | When                                             | Properties                                                                                                                                                                                            | Source                                                  |
| ---------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `$ai_generation` | A model provider returned a final response to Pi | `agent_name`, `conversation_id`, `task_id`, `triggered_by`, `user_id`, `owner_user_id`, `automation_source`, the scope properties, `stop_reason`, and PostHog's `$ai_*` model, token, and cost fields | `app/fragno/pi/extensions/posthog/posthog-extension.ts` |

No prompts, outputs, or tool arguments are sent.

### Exceptions

`$exception` is also sent from the server. The properties tell the cases apart:

| Case                 | Sent when                                                | Telling properties                                          |
| -------------------- | -------------------------------------------------------- | ----------------------------------------------------------- |
| Request failure      | A request handler or a streamed render throws            | `source: cloudflare-worker`, `request_id`                   |
| Durable hook failure | A durable hook attempt fails                             | `hook_namespace`, `hook_name`, `attempt`, `max_attempts`    |
| Object host error    | A Durable Object fails outside a hook                    | `host_error_stage`                                          |
| Workflow error       | A workflow run ends `errored`, beside its finished event | `workflow_name`, `workflow_instance_id`, `status`           |
| Codemode failure     | A Codemode run fails outside a workflow                  | `codemode_run_id`, `codemode_origin`, `codemode_error_kind` |

Workflow and Codemode exceptions are sent without a stack, as the error was stored without one.

## Metrics

Durable Objects also send PostHog metrics, which are series rather than events:
`durable_hook.attempts`, `object.host_errors`, `workflow.instances.finished`,
`codemode.runs.finished`, and `codemode.run.duration`.
