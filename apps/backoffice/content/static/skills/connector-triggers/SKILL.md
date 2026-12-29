---
name: connector-triggers
description: >
  Start workflows from provider events on a connected account, such as a new Gmail message:
  subscribe, pause, resume, or unsubscribe, and share the events with an organization.
disable-model-invocation: true
---

# Connector triggers

A Connector connection can deliver its provider's events, such as `gmail` / `message.received`, into
its owner's personal scope. The connection's `triggers.*` actions manage this; run them with
`integrations.execute` on the connection. Each event is billed, so subscribe only for a workflow
that starts from it.

## Subscribe

1. `triggers.types` lists the events the connection can deliver, with their source and type.
2. `triggers.subscribe` with `{ eventType }` starts delivering one. Subscribing again returns the
   same subscription: every workflow on the event shares it. Pass the same `idempotencyKey` to retry
   a subscribe whose answer you did not get.
3. Create a route on the event's `source` and `eventType`, such as `gmail` / `message.received`. The
   connection's first poll only records where to start, so mail already there is not sent. The
   gateway polls every 30 minutes, so an event can follow its message by up to half an hour.

A polled event's `pollInterval` in `triggers.types` gives a new subscription's interval and the
least the gateway accepts, in seconds. `triggers.setInterval` with `{ eventType, intervalSeconds }`
changes it from the next check: shorter when the person needs events sooner, longer to check less.
An event with a null `pollInterval` is pushed as it happens and has no interval.

`triggers.subscribe` fails with `TRIGGER_SUBSCRIPTION_REFUSED` when the gateway refuses, such as
`trigger_delivery_unavailable` before the environment's webhook is set up, or `insufficient_credit`.
Tell the person; retrying does not help.

## The event

- `actors.principal` is the account's owner; `subject` names the connection (`connectionId`), its
  owner (`userId`), and its address (`account`).
- The sender is the external initiator: match it with
  `{ actor: { participation: "initiator", scope: "external", source: "gmail", id: "customer@acme.com" } }`.
- Gmail's payload has `messageId`, `threadId`, `sender`, `to`, `subject`, `labelIds`, `receivedAt`,
  `internetMessageId`, and `emailKey`, but no body: read it with the connection's `gmail` actions.

## Pause, resume, unsubscribe

- `triggers.list` shows each subscription's `status` and `pauseReason`. `manual` means it was paused
  here, and `triggers.resume` starts it again; `connection_unavailable` means the account needs
  reconnecting first.
- `triggers.pause` stops delivery and billing and keeps the subscription. Events that happen while
  paused are not delivered later.
- `triggers.unsubscribe` stops the event for every workflow that uses it, in the person's scope and
  every organization it is shared with. List the routes that start from it first, and pause instead
  when unsure.

## Share with an organization

- `triggers.share` with `{ eventType, organizationId }` forwards the connection's events of that
  type into an organization the person belongs to. It needs a subscription. `triggers.unshare` stops
  it and keeps the subscription.
- The organization takes members' events through its forward accept `members-connector-events`,
  created on the first share. If an administrator disabled it, sharing fails and says so.
- Each member's copy of an email is its own event in the organization, with that member as
  principal. To act once per email, start the workflow with
  `instanceIdTemplate: "ticket-{{ $.payload.emailKey }}"`: the first copy starts the run and the
  rest skip. To act only on one member's mailbox, match
  `{ actor: { participation: "principal", scope: "internal", type: "user", id: "<userId>" } }`.
- Every share and unshare records `gmail` / `sharing.changed` in the organization.
