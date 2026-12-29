# ADR 0001: Provider events through Connector triggers

Status: accepted, built behind the `connector-triggers` flag. December 2026, LW-216.

A workflow should be able to start when something happens at a provider a person connected through
Connector, such as a new email in Gmail, and every workflow in the person's organization should be
able to use it, not only the person's own. Today nothing at a Connector provider reaches Backoffice
on its own. This page decides how OOMOL's triggers bring those events in, how each integration's
events become Leyway events, and how they reach the organization.

[Integrations](../integrations.md) is the map this builds on: the Connector layers, what the
Fragment stores, and how sources record events.

## Context

### What Backoffice does today

- Connector calls OOMOL's gateway to connect accounts, run catalog actions, and send proxy requests.
  Every call starts in Backoffice; the gateway never calls back.
- [Integrations, Limits](../integrations.md#limits) said OOMOL's triggers do not run on hosted
  connections. That is no longer so: with Backoffice's project key, `/v1/saas/trigger-types` lists
  Gmail's `gmail.on_message_received`, and `/v1/saas/trigger-subscriptions` lists the project's
  subscriptions.
- Other sources already bring events in: the API Fragment's webhook endpoints record
  `api.webhook.received`, and the GitHub App records `github.webhook.received`. Automations start
  from an event by its `source` and `eventType`. A capability declares each event it brings in
  (`automationEvents`), with a `payloadSchema` routes see and a `storedPayload` that keeps only part
  of it.
- Connector exists only in user scope: a provider account belongs to a person. An organization
  reaches a person's events through what Automations already has: a route in the person's scope
  forwards an event (`forward_event`), and the organization's forward accept
  (`{ from: { kind: "members" }, matcher }`) decides which members' events it takes in. A route can
  also grant `integrations.execute` on a named connection in another scope.

### What OOMOL offers

From OOMOL's [triggers](https://oomol.com/docs/saas-triggers/) and
[webhooks](https://oomol.com/docs/saas-webhooks/) guides, checked against the live gateway in
December 2026. The `@oomol-lab/connector` SDK (1.2.0) wraps neither; both are REST only.

- **Trigger types.** `GET /v1/saas/trigger-types?service=gmail` lists a service's triggers, each
  with a `configSchema` and an `eventSchema`. Gmail's new email trigger is
  `gmail.on_message_received`: polled, at least every 120 seconds, `definitionVersion` 2. Its config
  takes `labelNamesOrIds`, `readStatus`, `search`, `sender`, `includeDrafts`, `includeSpamAndTrash`,
  and `maxMessagesPerPoll` (1 to 100, default 25), and nothing else.
- **The Gmail payload.** `messageId`, `threadId`, `historyId` (or null), `labelIds`, `subject`,
  `sender` and `to` as header strings, and `messageTimestamp`. It has no RFC `Message-ID` and no
  `cc`. `gmail.fetch_message_by_message_id` with `format: "metadata"` returns the headers, the
  `Message-ID` among them; `gmail.get_message` does not.
- **Polling and push.** OOMOL runs every subscription. Gmail, Google Sheets, Calendar, and Drive,
  Notion, Airtable, OneDrive, and Outlook are polled. GitHub, Stripe, Slack, Shopify, and others
  push to OOMOL's own callback.
- **Subscriptions.** `POST /v1/saas/trigger-subscriptions` with the project key takes `userId`,
  `connectedAccountId`, `triggerId`, `config`, and `intervalSeconds`, and honors `Idempotency-Key`:
  `201` creates, `200` replays, and `409` refuses the same key with a different request. The list
  filters by `userId`, `connectedAccountId`, and `status`, up to 100 at a time. `PATCH /{id}` sets
  `status` to `paused` or `active`; `DELETE /{id}` removes one. `pauseReason` says why one is
  paused: `manual` when Backoffice paused it, or `connection_unavailable`, `config_invalid`,
  `delivery_unavailable`, or `checkpoint_reset_required` when OOMOL did. The first poll only records
  where to start, so existing emails are not sent; `initialized` turns true after it.
- **Delivery.** OOMOL POSTs each event to the project's webhook, at most three per project, set in
  OOMOL Console or through `POST /v1/saas/projects/{projectId}/webhooks`. Without an active webhook
  subscribed to `trigger.message`, subscribing fails with `409 trigger_delivery_unavailable`. A
  trigger event is `trigger.message`, with `subscriptionId`, `triggerId`, `externalUserId`,
  `connectedAccountId`, `service`, and `payload`. The same webhook can also carry
  `connection.succeeded` and `connection.failed`.
- **Signature.** `x-oo-signature: t=<unix seconds>,v1=<hex>` is HMAC-SHA256 of `"<t>.<raw body>"`
  under the webhook's `whsec_...` secret, checked within 300 seconds. During a rotation the header
  carries one `v1` per secret; any match is enough.
- **Retries.** OOMOL retries 408, 425, 429, 5xx, timeouts, and network errors up to 8 times over
  about 3.7 hours, under the same envelope `id`. Any other 4xx stops delivery. A request times out
  after 10 seconds, and redirects are not followed.
- **Billing.** Each event is billed once, on its first successful delivery. A team without credit
  gets `402 insufficient_credit` when it subscribes.

## Decision

Backoffice subscribes to OOMOL's triggers per connected account and receives every delivery at one
signed endpoint. It translates each delivery into a Leyway event of the integration, such as `gmail`
/ `message.received`, records it in the person's scope, and forwards it into the person's
organization when they shared it.

```mermaid
sequenceDiagram
  participant P as Provider (Gmail)
  participant G as OOMOL gateway
  participant W as Worker<br/>POST /api/connector-webhook
  participant O as PROJECT_CONNECTOR object<br/>(the person's scope)
  participant A as Automations<br/>(the person's scope)
  participant Org as Automations<br/>(the organization)

  G->>P: poll every intervalSeconds
  P-->>G: new message
  G->>W: trigger.message, x-oo-signature
  W->>O: POST /trigger-events, raw body and signature,<br/>to the scope externalUserId names
  O->>O: check signature, own subscription and account?<br/>store the delivery once, fire onTriggerEvent
  O-->>W: 200
  W-->>G: 200
  O->>G: onTriggerEvent: gmail.fetch_message_by_message_id<br/>(the Message-ID, for emailKey)
  O->>A: translate, ingestEvent gmail / message.received
  A->>Org: forward_event, if shared<br/>(the organization's members accept)
```

### 1. One endpoint, routed by `externalUserId`

- The Worker serves `POST /api/connector-webhook` outside every scope, because OOMOL has one webhook
  per project, not one per person. The path stays out of `/api/connector/<scope>`, so no scope
  segment can collide with it.
- The endpoint only routes. It reads `data.externalUserId` from the unverified body to choose the
  object, and passes the raw body and headers on unchanged. `externalUserId` is the scope's path
  segment (`workers/project-connector-object.ts`), so no routing table is needed, unlike GitHub's
  installation router. A body without one, or one that is not a user scope, is answered `200`, since
  retrying cannot fix it.
- The object's `POST /trigger-events` is the edge: the Fragment checks the signature over the raw
  body against its `webhookSecret`, from `OOMOL_CONNECTOR_WEBHOOK_SECRET`, and the timestamp within
  300 seconds, before it reads anything. A bad signature is `401`. Checking it there, not in the
  Worker, keeps the check beside the secret and makes the Fragment safe for any integrator.
- The endpoint answers `2xx` only after the object has committed the delivery, so OOMOL retries
  anything Backoffice did not store.
- One endpoint and one secret per environment. Each environment has its own OOMOL project key
  already; the webhook belongs to the same project. Without the secret, `POST /trigger-events`
  answers `503`, so OOMOL keeps retrying until it is set.

### 2. The object owns subscriptions and deduplicates deliveries

The signature proves OOMOL sent the event. The object checks the event belongs to it:

- `POST /trigger-events` finds the subscription by `subscriptionId` and checks that its connected
  account is `connectedAccountId` and its owner is `externalUserId`. An event for a subscription the
  object does not hold, such as a late delivery after an unsubscribe, is answered `200` and dropped.
- It inserts the delivery under the envelope `id`. A redelivery finds the row and does nothing, so
  OOMOL's retries never record an event twice. In the same transaction it fires the durable
  `onTriggerEvent` hook with OOMOL's payload unchanged.
- The hook, not the endpoint, translates and records: it may call the gateway, as Gmail's does for
  the `Message-ID`, and that call must not hold OOMOL's 10-second delivery open. The hook retries
  until the event is recorded.
- A delivery row is deleted a week later by a hook scheduled with it, like webhook and GitHub
  deliveries.

New Fragment tables, in the Fragment's spirit of storing only ownership while OOMOL keeps the rest:

| Table                 | Holds                                                                                                                |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `triggerSubscription` | OOMOL's subscription ID, the connected account and its named connection, the trigger ID, and the config it was given |
| `triggerEvent`        | one delivery by envelope ID, for a week, so a redelivery is recognized                                               |

Whether a subscription is initialized or paused, and why, is read from OOMOL when listed, not
copied: OOMOL changes it without telling Backoffice.

### 3. Explicit subscriptions, as Connector actions

A subscription costs credit per event and polls a person's mailbox, so Backoffice creates one only
when asked. A subscription is per connected account and Leyway event type, and every workflow that
uses the event shares it: subscribing again returns the existing one, so two workflows never make
OOMOL send and bill an email twice. Backoffice subscribes a polled trigger with an `intervalSeconds`
of 30 minutes instead of OOMOL's default of two, so a mailbox is polled 48 times a day instead of
720; each translator sets its trigger's default and minimum, null for a push trigger. The owner
changes it with `triggers.setInterval`, which the connection's settings show. Each Connector
connection publishes source-owned actions, like `request`:

| Action                 | Does                                                                                                                             | Permission           |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `triggers.types`       | the Leyway event types the service has a translator for, with their payload schemas                                              | `connections.read`   |
| `triggers.list`        | the connection's subscriptions, with OOMOL's status, `pauseReason`, and `initialized`, and the organizations each is shared with | `connections.read`   |
| `triggers.subscribe`   | subscribes to an event type                                                                                                      | `connections.manage` |
| `triggers.unsubscribe` | deletes one, and its sharing                                                                                                     | `connections.manage` |
| `triggers.pause`       | stops OOMOL polling and billing, keeping the subscription                                                                        | `connections.manage` |
| `triggers.resume`      | starts it again                                                                                                                  | `connections.manage` |
| `triggers.setInterval` | changes how often OOMOL polls a polled subscription, from its next poll, at least the trigger's minimum                          | `connections.manage` |
| `triggers.share`       | shares the connection's events of a type with an organization (decision 5)                                                       | `connections.manage` |
| `triggers.unshare`     | stops sharing them                                                                                                               | `connections.manage` |

- `triggers.subscribe` takes a Leyway event type, such as `message.received`; the translator names
  the OOMOL trigger and config behind it. It calls OOMOL from the route before its mutation, as
  connecting does, with `Idempotency-Key` set to an ID the caller passes, so a retried call with the
  same ID finds the same subscription instead of a second billed one.
- Subscribing and sharing are separate actions: sharing changes who sees the events, not whether
  OOMOL sends them, so a person stops sharing without losing their own workflows' events, and shares
  again without a new subscription.
- `triggers.pause` and `triggers.resume` set OOMOL's `status`. A paused subscription delivers
  nothing and is not billed; a resume starts from where OOMOL then is, so mail that arrived while it
  was paused is not sent. `triggers.list` tells Backoffice's pause (`manual`) from OOMOL's own, such
  as `connection_unavailable` after consent was revoked, so an agent knows whether to resume or to
  reconnect.
- `triggers.unsubscribe` stops the event for every workflow that uses it, in the person's scope and
  in the organization. The skill tells agents to check which routes start from the event first, and
  to pause instead when it is unsure.
- Unsubscribing deletes the row and fires a durable `deleteGatewaySubscription` hook, which calls
  OOMOL after the commit and retries, like `deleteGatewayAccount`. A subscription OOMOL no longer
  has counts as deleted.
- Disconnecting a connection deletes its subscriptions in the same transaction and fires the same
  hook for each, so no subscription outlives its account.
- The configuring-integrations skill tells agents to subscribe when they build a workflow that
  starts from a provider event, and to unsubscribe or pause when they remove it.

### 4. Translated events, one source per integration

OOMOL's trigger payloads are OOMOL's contract, not ours. Each integration Backoffice supports gets a
translator that turns its OOMOL triggers into Leyway events, so a workflow binds to "new Gmail
email" in Leyway's terms and survives OOMOL changing its payload.

- The event's `source` is the Connector service, such as `gmail` or `outlook`, and its `eventType`
  is Leyway's name for what happened, such as `message.received`. The same event type means the same
  thing across integrations; its payload is the integration's own.
- A translator lives beside the Connector source (`connector-trigger-events.ts`), one per service,
  and holds the event types it offers, the OOMOL trigger and config behind each, and the function
  from OOMOL's payload to the event. It is the edge: it validates OOMOL's payload and builds a
  payload Backoffice then trusts.
- The translator runs in the `onTriggerEvent` hook. Gmail's reads the message's `Message-ID` through
  `gmail.fetch_message_by_message_id` with `format: "metadata"` on the same account, and builds the
  `emailKey` from it (decision 6).
- A payload the translator refuses is logged and dropped, since retrying would refuse it again; the
  live tests and the translator's scenario test catch a changed payload first.
- The Connector capability declares each translated event in `automationEvents`, as the API and
  GitHub capabilities do, with its `payloadSchema`, `subjectSchema`, `storedPayload`, and example.
  Agents and the Automations pages find it in the catalog like any other event.
- Gmail's `message.received` payload is small, so it is stored whole: the message and thread IDs,
  `internetMessageId` and `emailKey`, sender, recipients, subject, labels, and received time. A
  workflow that needs the body or an attachment reads it with the connection's `gmail` actions, so a
  busy inbox never fills the event log or the browser's replica of it.
- The event says whose account it came from in fields Backoffice sets, not the payload: see
  decision 6.
- The event's ID is the envelope ID, so a redelivery of the same copy is recorded once, in the
  person's scope and after a forward.
- Only translated triggers can be subscribed to. Adding one is a translator, its declared event, and
  a scenario test. Services Backoffice already brings events in from natively, such as GitHub and
  Telegram, get no translator: their native source stays the one source of their events.
- First translator: Gmail `message.received`. Outlook `message.received` and Google Calendar
  `event.created` and `event.updated` follow.

### 5. Shared with the organization by forwarding

A person's email belongs to them, so the event is recorded in their own scope first, and reaches the
organization only when they share it and the organization accepts it. Both steps are the forwarding
Automations already has; this ADR adds no new sharing mechanism.

```mermaid
flowchart LR
  S["triggers.share<br/>(member)"] --> R["Route in the member's scope<br/>connector-share:…<br/>enabled"]
  R -- forward_event --> Acc{"Organization accept<br/>members-connector-events<br/>enabled"}
  Acc --> E["gmail / message.received<br/>in the organization"]
  U["triggers.unshare<br/>(member)"] -. disables .-> R
  Adm["Administrator"] -. disables .-> Acc
  Leave["Member leaves"] -. disables .-> R
```

- **Two switches.** The member's switch is a route in their scope that forwards the connection's
  events of one type into the organization, matched on `subject.connectionId`. Its ID is fixed,
  `connector-share:<orgId>:<service>:<eventType>:<connectionId>`, so `triggers.share` creates it
  once and later only enables it, and `triggers.unshare` disables it. The organization's switch is
  its forward accept. The OOMOL subscription is untouched by either.
- **The organization's accept is on by default.** The first share into an organization creates the
  accept `members-connector-events`: enabled, from `members`, and matching only the sources that
  have a translator, such as `gmail`. It is a real accept, listed with the others, so an
  administrator turns members' Connector events off by disabling it, or narrows it with a matcher.
  Creating it on first share, rather than with every organization and a backfill, gives every
  organization the same default with no migration. A share into an organization whose accept is
  disabled fails and says so; one whose accept was deleted gets it again.
- **Only members share.** `triggers.share` checks the person is a member of the organization. The
  kernel refuses a forward from someone who left anyway (`#userMayEmitEvents`); when a member leaves
  or is removed, Backoffice also disables their share routes into that organization, so the route
  stops trying and the person's own list shows it unshared.
- **Each member's copy stays its own.** The route forwards the event with its ID unchanged, never an
  `idTemplate`, so each member's copy stays its own event in the organization. Its source and type
  stay too, so any of the organization's workflows binds to `gmail` / `message.received`.
- **The organization sees what is shared.** Each share and unshare records `gmail` /
  `sharing.changed` in the organization: who, which connection and account, which event type, and
  whether it is now shared. It is kept as state under `<userId>:<connectionId>:<eventType>`, so the
  organization's latest state per share says whose mailboxes flow in.
- An organization workflow that reads the message, such as its body, does so on the member's
  connection through a route grant: `integrations.execute` on
  `{ scope: { kind: "user", userId }, connectionId }`. The grant only narrows; the kernel still
  requires the route's principal to hold the permission (see open questions).
- Sharing is per person, connection, and event type, and the accept's matcher can narrow it further,
  such as to one label. Nobody's mail reaches the organization because someone else set up a
  workflow.

### 6. Every event says whose mailbox it came from

When several members share, the organization receives one event per member's copy of an email. Each
copy says whose mailbox it came from, in fields Backoffice sets and a payload cannot forge, and each
workflow decides whether it acts per copy or once per email.

#### Scenario: A, B, and C connected Gmail

Members A, B, and C of one organization each connected Gmail, subscribed to `gmail` /
`message.received`, and shared it with the organization, which accepts its members' `gmail` events
by default. A customer writes to A and B, with C in cc.

```mermaid
sequenceDiagram
  participant Cust as customer@acme.com
  participant G as OOMOL gateway
  participant SA as A's scope
  participant SB as B's scope
  participant SC as C's scope
  participant Org as Organization
  participant WF as Ticket workflow

  Cust->>G: one email, three mailboxes
  Note over G: one subscription per mailbox,<br/>so three trigger.message events
  G->>SA: evt_oo_111 (A's mailbox)
  G->>SB: evt_oo_222 (B's mailbox)
  G->>SC: evt_oo_333 (C's mailbox)
  Note over SA,SC: each records gmail / message.received<br/>principal = its owner, subject.account = its address
  SA->>Org: forward evt_oo_111, ID unchanged
  SB->>Org: forward evt_oo_222, ID unchanged
  SC->>Org: forward evt_oo_333, ID unchanged
  Note over Org: three events, told apart by<br/>principal and subject.account
  Org->>WF: route: start ticket-{emailKey}
  Note over WF: first copy starts the run
  Org-->>WF: second and third copies: the run exists, the route skips
```

In the organization, B's copy is:

```jsonc
{
  "id": "evt_oo_222", // OOMOL's event ID, one per mailbox
  "source": "gmail",
  "eventType": "message.received",
  "actors": {
    // Who sent it, as an external address.
    "initiator": {
      "scope": "external",
      "source": "gmail",
      "type": "sender",
      "id": "customer@acme.com",
      "role": "initiator",
    },
    // Whose mailbox it is: set by B's Connector object from its own scope.
    "principal": { "scope": "internal", "type": "user", "id": "user_B", "role": "principal" },
    "delegation": [],
  },
  "subject": {
    "scope": { "kind": "user", "userId": "user_B" },
    "userId": "user_B",
    "connectionId": "connector#n_AbC…", // the same string as A's if both named theirs "work"
    "account": "b@us.com",
  },
  "causation": {
    "kind": "forward",
    "from": { "scope": { "kind": "user", "userId": "user_B" }, "routeId": "connector-share:…" },
  },
  "payload": {
    "messageId": "18f2b…", // Gmail's, per mailbox
    "threadId": "18f2b…",
    "internetMessageId": "<CAF…@mail.gmail.com>", // the same in every mailbox
    "emailKey": "9f2c…", // SHA-256 of internetMessageId
    "sender": "Customer <customer@acme.com>",
    "to": "a@us.com, b@us.com",
    "subject": "Invoice question",
    "labelIds": ["INBOX", "UNREAD"],
    "receivedAt": "2026-12-29T09:14:00.000Z",
  },
}
```

A's and C's copies differ in `id`, `principal`, `subject`, `causation`, and `messageId`, and agree
on `internetMessageId` and `emailKey`. OOMOL's payload has no `cc`, so C's copy says nothing of why
it reached C; a workflow that needs the cc reads the message.

#### Where each field comes from

| Field                                    | Says                  | Set by                                                    | Use it for                                                   |
| ---------------------------------------- | --------------------- | --------------------------------------------------------- | ------------------------------------------------------------ |
| `actors.principal`                       | whose mailbox         | the Connector object, from its own scope                  | matchers: `{ actor: { participation: "principal", ... } }`   |
| `subject.account`                        | the mailbox's address | the Connector object, from the account's provider profile | what people read on Automations pages and in an agent's view |
| `subject.userId`, `subject.connectionId` | the account to act on | the Connector object                                      | the grant that reads or replies from that account            |
| `actors.initiator`                       | who sent it           | the translator                                            | matchers on the sender, such as everything from one customer |
| `causation.from.scope`                   | who shared it         | Automations, on every forward                             | audit                                                        |
| `payload.emailKey`                       | which email           | the translator, from the message's `Message-ID`           | `instanceIdTemplate`, to act once per email                  |

- Matchers cannot read actors by path (`isAutomationActorProvenancePath` in `routing.ts`), only
  through actor matchers, so a payload never poses as a member's mailbox. Forwarding copies actors
  unchanged.
- The connection ID alone never names an account in the organization: a Connector address holds
  project, configuration, and connection name, not the person (`connector-connection-id.ts`). Every
  grant names `{ scope: { kind: "user", userId }, connectionId }`.

#### What a workflow chooses

| The workflow wants          | Its route                                                                                                |
| --------------------------- | -------------------------------------------------------------------------------------------------------- |
| once per email              | `instanceIdTemplate: "ticket-{{ $.payload.emailKey }}"`: the first copy starts the run, the rest skip    |
| once per member's copy      | `instanceIdTemplate` from the event ID                                                                   |
| only B's mailbox            | `{ actor: { participation: "principal", scope: "internal", type: "user", id: "user_B" } }`               |
| only mail from one customer | `{ actor: { participation: "initiator", scope: "external", source: "gmail", id: "customer@acme.com" } }` |

- Which copy starts a once-per-email run depends on polling timing. Such a workflow uses the copy's
  account only to reach the message, never as "who the email was for": that is `to`, and the cc in
  the message.
- A mail without a `Message-ID` gets the per-mailbox `messageId` as its `emailKey`, so it arrives
  but is not merged.
- A sender who knows a real email's `Message-ID` can send another with the same one first, and a
  once-per-email workflow acts on theirs. Gmail has the same exposure within one mailbox; other
  headers are as easy to forge, so matching on them would add no protection.
- OOMOL bills each copy: three mailboxes, three events, whatever the workflows do with them.

### 7. Rollout: the backend runs for everyone, exposure is flagged for developers

The backend ships enabled and unflagged. What people and agents can see and call is behind one
Backoffice feature flag, `connector-triggers`, off by default and turned on only in the developers'
own scopes: niklas@rejot.dev and wilco@rejot.dev. Developers use the feature on production as it is
built; nobody else can find it.

```mermaid
flowchart LR
  subgraph Always["Backend: always on"]
    WH["Webhook endpoint<br/>POST /api/connector-webhook"]
    FR["Fragment tables, routes, hooks<br/>gateway client"]
    TR["Translators, event recording,<br/>forwarding, default accept"]
  end

  FLAG{"connector-triggers<br/>Backoffice flag<br/>on in developers' user scopes"}

  subgraph Exposed["Exposure: only when the flag is on"]
    ACT["triggers.* actions<br/>in integrations.describe and execute"]
    SKILL["Skill section<br/>on triggers and sharing"]
    CAT["Translated events<br/>in the Automations catalog"]
    UI["Integrations and Automations pages:<br/>subscriptions, pause, share"]
  end

  FLAG --> ACT & SKILL & CAT & UI
  ACT --> FR
  UI --> FR
  FR --> WH
  WH --> TR
```

**Always on, unflagged:**

- The webhook endpoint, the object's `POST /trigger-events`, and the `onTriggerEvent` hook.
- The Fragment's tables, routes, and hooks, and the gateway client's trigger calls.
- The translators, event recording, forwarding, `sharing.changed`, and disabling a departed member's
  share routes.
- The Worker secret `OOMOL_CONNECTOR_WEBHOOK_SECRET` and the OOMOL project's webhook, per
  environment.

None of it does anything until a subscription exists, and only flagged surfaces create one.

**Behind `connector-triggers`:**

| Surface                                                                        | Off                                                                                                           |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `triggers.*` actions on Connector connections                                  | not published: `integrations.describe` omits them, and `integrations.execute` refuses them as unknown actions |
| The skill's section on triggers and sharing                                    | left out of the skill the agent loads                                                                         |
| Translated event definitions (`gmail` / `message.received`, `sharing.changed`) | left out of the Automations catalog agents and pages list                                                     |
| Integrations page: subscriptions, pause, share                                 | not rendered                                                                                                  |

**The flag:**

- Defined in `app/fragno/feature-flags/definitions.ts`:
  `"connector-triggers": featureFlag({ description: "Show Connector triggers: subscribing to provider events, pausing them, and sharing them with an organization, to agents and on the Integrations and Automations pages.", default: false })`.
- Turned on with an override on each developer's user scope, through the admin overrides tools:
  `admin.featureFlagsSet({ scope: "user:<id>", key: "connector-triggers", value: "on" })`. Adding a
  developer is one more override.
- Read on the server through `isFeatureEnabledInScope`, or the request's `getFeatureFlag`, which
  reads a scope's overrides once per request. The browser never decides, so a page and the agent in
  it always agree.

**Which scope it is read in:**

- Connector surfaces live in user scope, so they read the flag in that scope: the developer's own.
- Organization surfaces, such as the organization's Automations catalog and its accepts, read it in
  the personal scope of the person looking, or of the person the agent acts for. Reading it in the
  organization's scope would need an organization override, which would show the feature to every
  member.
- An automation's agent reads it in its route principal's personal scope. A run without a person,
  such as one System starts, sees the feature off.
- Widening the rollout is an override on a larger scope: the rejot organization once everyone there
  should see it, then the flag's default when it ships.

**What the flag is not:**

- Not authorization. Every route still checks its permission, and unpublished actions are refused by
  the same rule as any unknown action. The flag only decides what is offered.
- Not a kill switch for events. Subscriptions a developer created keep delivering, and their events
  keep starting workflows, if the flag is turned off; pausing or unsubscribing stops them.

**Removing it:** once the feature ships to everyone, the flag, its overrides, and its checks are
deleted, as the definitions file asks of every flag. Nothing in the backend depends on it.

## Consequences

- Workflows in a person's scope and in their organization can start from Gmail, Outlook, Calendar,
  and every other integration with a translator, without polling through actions.
- Every supported integration costs a translator and its scenario test. Integrations OOMOL offers
  triggers for but Backoffice has no translator for stay unavailable until someone writes one.
- The organization holds one event per member's copy of an email. Workflows that act once per email
  say so in their `instanceIdTemplate`; forgetting it acts once per copy.
- An organization sees a member's events once the member shares them, unless an administrator
  disabled its default accept; the payload, such as a subject and sender, is visible to the
  organization's workflows and Automations pages from then on.
- Events from polled services arrive up to 30 minutes late, plus OOMOL's processing. Workflows that
  need sooner have to wait for push triggers at OOMOL, or for a shorter interval.
- Every event is billed by OOMOL. An agent that forgets to unsubscribe keeps paying until the
  connection is disconnected; `triggers.list` and the Integrations page make that visible.
- Only developers see the feature until the flag is removed, but the backend runs in every
  environment from the first release, so it meets real deliveries before anyone else depends on it.
- The list of developers lives in flag overrides, beside PostHog's Developers cohort, which stays
  for analytics. With two developers the duplication is cheap; adding one means both.
- The endpoint is public and unscoped, a first for Connector. Its trust rests on one secret per
  environment; a leaked secret lets anyone inject events for any person, so it lives only in Worker
  secrets and is rotated through OOMOL's 24-hour grace period.
- A subscription created at OOMOL whose route then fails to commit is left orphaned and billed. The
  idempotency key covers retries; a caller that gives up leaves it until a reconciliation exists
  (see open questions).

## Order of work

1. Gateway client calls for subscriptions, and the fake gateway's version of them with signed
   delivery, in `project-connector-fragment`.
2. Fragment tables, the subscription routes, `POST /trigger-events`, the `onTriggerEvent`,
   `deleteGatewaySubscription`, and delivery-expiry hooks, and disconnect deleting subscriptions.
3. The Gmail translator and its declared `gmail` / `message.received` and `sharing.changed` events.
4. The webhook endpoint, the secret, and the object's hook recording the event.
5. The `connector-triggers` flag, and the Connector source's `triggers.*` actions behind it.
6. Sharing: the share route, the default accept, `sharing.changed`, and disabling share routes when
   a member leaves.
7. The skill's section, the Integrations page, and the catalog, behind the flag.
8. Scenario tests: subscribe, deliver a signed `trigger.message`, redeliver it, and see one event
   start a workflow in the person's scope and one in the organization; the A, B, and C scenario of
   decision 6; and the flag off, where the actions and events are absent and a delivery for an
   existing subscription is still recorded.
9. The live tests below, then the OOMOL project's webhook per environment.

## To test against the live gateway

1. **Hosted triggers.** Done: trigger types and subscriptions answer for the project key.
2. **Delivery.** Add the project's webhook for the environment, subscribe a test Gmail account to
   `gmail.on_message_received`, and check that subscribing succeeds rather than
   `409 trigger_delivery_unavailable`.
3. **First poll.** Check that `initialized` turns true without an event for mail already there, then
   send a mail and time its delivery.
4. **Payload.** Record the `payload` of a plain mail and one with an attachment, and compare them
   with the translator.
5. **Signature.** Verify a real delivery's `x-oo-signature`, and confirm which secrets sign during a
   rotation.
6. **Pause and resume.** Check that mail arriving while paused is not sent after the resume.
7. **Disconnect.** Delete a connected account with a live subscription and check whether OOMOL
   deletes, pauses, or keeps the subscription.

## Open questions

- **Reconciliation.** OOMOL lists a project's subscriptions, so a reconciliation can delete those
  Backoffice does not hold, such as one created by a subscribe whose commit failed. Not built yet.
- **Full payload across a forward.** Gmail's payload is stored whole, so a forward carries it all. A
  translator that stores a summary would have to settle what the organization sees.
- **Organization routes on a member's connection.** Whether a route's principal in the organization,
  such as an administrator, holds `integrations.execute` in a member's personal scope, so the grant
  in decision 5 can work. The kernel's TODO on organization-owned objects reaching user scopes
  without a membership check (`kernel.ts`) has to be settled first.
- **Connection events.** `connection.succeeded` and `connection.failed` could replace the refresh on
  the OAuth return that finds out about consent. Out of scope here; the endpoint can take them
  later.
- **Credit.** How `402 insufficient_credit` reaches the person, and whether Leyway passes trigger
  costs on through its own billing.

## Alternatives considered

- **Poll through actions in a scheduled workflow.** Works today with no new code, but every workflow
  reimplements a cursor, runs on Backoffice's compute every few minutes per account, and misses
  push-only events. Triggers move the polling to OOMOL, which already keeps the cursor.
- **Subscribe on every connect.** Simplest for agents, but bills events and polls mailboxes no
  workflow reads.
- **Derive subscriptions from automations.** Subscribe when an automation that starts from a
  Connector trigger is enabled, and unsubscribe when the last one goes. No subscription would
  outlive its use, but Automations would have to call Connector and share each subscription across
  automations. Worth revisiting once explicit subscriptions show how agents use them.
- **OOMOL's trigger IDs and payloads as events.** `connector` / `gmail.on_message_received` with
  OOMOL's payload unchanged needs no translators and covers every trigger at once, but every
  workflow would depend on OOMOL's payload, and a change at OOMOL would break them silently.
- **One generic `connector.trigger.received` event.** Matches `api.webhook.received`, but every
  automation would need a reclassifying route to tell a new email from a calendar change.
- **Organization-owned Connector accounts.** Connect a shared mailbox in the organization's scope,
  so its events land there directly. Fits shared inboxes, but Connector would have to exist outside
  user scope, and a personal account would still need forwarding. Worth a separate ADR when a shared
  inbox needs it.
- **Share on subscribe.** A `share` argument on `triggers.subscribe` saves a call, but ties who sees
  the events to whether OOMOL sends them: unsharing would unsubscribe, and the person's own
  workflows would lose their events.
- **Create the default accept with every organization.** Matches "on by default" literally, but
  needs a hook on organization creation and a backfill for existing ones, for an accept that does
  nothing until someone shares.
- **Deduplicate at the forward.** An `idTemplate` built from `emailKey` would let the organization
  hold one event per email, but the first copy would erase the others, and with them which members
  received it. Deduplicating per workflow keeps both.
- **Record into the organization directly from the Connector object.** Saves the forward route, but
  adds a second sharing mechanism beside Automations' forwards and accepts, with its own consent.
- **A PostHog flag on the Developers cohort.** Would reuse the cohort and bring percentage rollouts
  and exposure measurement. But it adds the first server-side PostHog flag check to every page load
  and agent tool build, which needs a cron, KV, and a local evaluator to stay off the request path
  in Workers; agents without a viewing person have no obvious person to evaluate for; and Backoffice
  would have two flag systems. Worth it when Backoffice wants gradual rollouts or measured launches
  as a whole, not for one feature's on and off.
- **Flag the backend too.** Would keep the endpoint and tables dark, but then developers test a
  different system from the one that ships, and turning the flag off would drop deliveries OOMOL is
  already sending.
- **Provider push directly to Backoffice, such as Gmail's Pub/Sub watch.** Faster than polling, but
  needs Backoffice's own OAuth client and per-provider plumbing, which Connector exists to avoid.
