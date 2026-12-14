---
name: email
description:
  "A person's ley.run address, the integration backoffice#email, such as quiet-amber-falcon@ley.run.
  Use when the user wants an address to forward email to, wants to act on email that arrives there,
  such as forwarded receipts, wants to reply from it or email themselves, or asks about
  backoffice#email or its email events."
---

# Email

A person's email address is the integration `backoffice#email`, at the email domain, such as
`quiet-amber-falcon@ley.run`. Each person has one, theirs for good. Email delivered there arrives in
their scope as events, and they send from it.

The address lives in the person's own scope. From an organization or project scope, reach it through
`context.user(userId)`, whose `integrations` and `router` act in the person's scope.

## 1. Get the address

Set up `backoffice#email`, then read the address from the connection's `name`. Setup gives the
person the address they already have, if any:

```js
async () => {
  const target = { connectionId: "backoffice#email" };
  await integrations.setup({ ...target, kind: "check" });
  await integrations.setup({ ...target, kind: "input", input: {} });
  return (await integrations.get(target)).name;
};
```

Report a `blocked` reason as it stands.

**Complete when** you have the address.

## 2. Receive or send

Read the reference for the user's request and follow it:

- **Receiving**: handing the address over, acting on email that arrives at it, or its
  `message.received` events: `/static/skills/email/references/receiving.md`.
- **Sending**: replying to an email, here or from an automation, or emailing the person:
  `/static/skills/email/references/sending.md`.

## Pause, resume, or replace

- **Pause** on the user's instruction:
  `integrations.disconnect({ connectionId, confirm: connectionId })` stops delivery. Email sent
  meanwhile reaches no one.
- **Resume** with setup, which brings back the same address.
- **Replace** only through support: a person keeps one address so nobody gathers them. When the user
  wants a new one, such as after spam, or one with a name they choose, tell them to contact support.
